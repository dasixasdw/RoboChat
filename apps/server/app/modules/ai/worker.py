"""AI Run 后台 Worker。

Provider 流式阶段不持有数据库事务：只在认领、状态转换和运行统计时使用短事务，
避免长连接占满数据库连接池，并防止 token 推送阻塞 API 查询。
"""

from __future__ import annotations

import asyncio
import contextlib
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import structlog

from app.core.config import Settings
from app.core.db import get_sessionmaker
from app.core.errors import AppError, ErrorCode
from app.core.events import DomainEvent, get_event_bus
from app.core.tasking import TaskQueue
from app.modules.ai.bot_crypto import BotContextItem, get_bot_crypto
from app.modules.ai.bridge import AIEventRelay
from app.modules.ai.context import AIContextBuilder
from app.modules.ai.control import clear_cancel, is_cancel_requested, request_cancel
from app.modules.ai.events import (
    EVENT_AI_DELTA,
    EVENT_AI_FAILED,
    EVENT_AI_FINALIZE_REQUIRED,
    AIDeltaPayload,
    AIFailedPayload,
    AIFinalizeRequiredPayload,
)
from app.modules.ai.principal import AI_PRINCIPAL_ID
from app.modules.ai.provider import ProviderRegistry
from app.modules.ai.repository import AIRunRepository
from app.modules.ai.schemas import (
    AIChatRequest,
    AIMessage,
    AIRunCreateRequest,
    AIRunMessage,
    AIUsageOut,
)
from app.modules.ai.secrets import AISecretBox
from app.modules.ai.tools import (
    ToolCallRunner,
    ToolContext,
    ToolRegistry,
    get_default_tool_registry,
)
from app.modules.conversations import ConversationService
from app.modules.extensions import (
    McpClientSession,
    McpToolAdapter,
    get_extension_catalog,
    make_mcp_tool_name,
    resolve_bot_extensions,
)
from app.modules.messages import MessageService
from app.modules.todos import TodoService
from app.modules.usage import UsageService
from app.modules.users import UserService

logger = structlog.get_logger(__name__)

AI_RUN_TASK = "ai.run"


class _RunCancelled(Exception):
    def __init__(self, partial: str = "") -> None:
        super().__init__("AI run cancelled")
        self.partial = partial


class _RunTimedOut(Exception):
    def __init__(self, partial: str = "") -> None:
        super().__init__("AI run timed out")
        self.partial = partial


class _ProviderFallback(Exception):
    pass


class _PartialProviderError(Exception):
    def __init__(self, error: AppError, partial: str) -> None:
        super().__init__(error.message)
        self.error = error
        self.partial = partial


@dataclass(slots=True)
class _RunState:
    id: uuid.UUID
    conversation_id: uuid.UUID
    user_id: uuid.UUID | None
    actor_type: str
    bot_id: uuid.UUID | None
    bot_name: str | None
    draft_id: str
    provider: str
    model: str
    attempt: int
    max_attempts: int
    input_ciphertext: str
    api_key_ciphertext: str | None
    recipients: list[uuid.UUID]
    context_chars: int
    first_token_ms: int | None = None
    elapsed_ms: int | None = None
    tokens_in: int | None = None
    tokens_out: int | None = None


@dataclass(slots=True)
class _StreamResult:
    content: str
    provider: str
    model: str
    first_token_ms: int | None
    elapsed_ms: int
    usage: AIUsageOut | None


class _BotConversationReader:
    """给工具的、只读当前会话且经 Bot 解密校验的消息读取句柄。

    会话 ID 与 Bot ID 在构造时被固定，工具无法通过参数改写；读取走
    :meth:`AIRunWorker._decrypt_bot_messages`，复用 ``list_recent_for_bot`` +
    Bot 加密适配器的权限/解密边界，不暴露数据库 Session 或事件总线。
    """

    def __init__(self, worker: AIRunWorker, conversation_id: uuid.UUID, bot_id: uuid.UUID) -> None:
        self._worker = worker
        self._conversation_id = conversation_id
        self._bot_id = bot_id

    async def recent_messages(self, *, limit: int = 20) -> list[AIMessage]:
        count = max(1, min(limit, self._worker._settings.ai_context_max_messages))
        messages = await self._worker._decrypt_bot_messages(
            conversation_id=self._conversation_id, bot_id=self._bot_id, limit=count
        )
        return [
            AIMessage(
                role="assistant" if message.role == "bot" else message.role,
                content=message.content,
            )
            for message in messages
        ]


class _BotTodoAccessor:
    """给工具的、只操作当前会话且经 Bot 成员校验的待办读写句柄。

    会话 ID 与 Bot ID 在构造时被固定，工具无法通过参数指定其它会话；每次
    操作都会新建短事务并复用 ``TodoService``（内部做 ``require_bot_member``）。
    """

    def __init__(self, worker: AIRunWorker, conversation_id: uuid.UUID, bot_id: uuid.UUID) -> None:
        self._worker = worker
        self._conversation_id = conversation_id
        self._bot_id = bot_id

    async def create(
        self,
        *,
        content: str,
        assignee: str | None = None,
        due: str | None = None,
        priority: str | None = None,
    ) -> dict[str, Any]:
        async with self._worker._session_factory() as session:
            todo = await TodoService(session).create(
                conversation_id=self._conversation_id,
                bot_id=self._bot_id,
                content=content,
                assignee=assignee,
                due=due,
                priority=priority,
            )
            return todo.model_dump(mode="json")

    async def pending(self, *, limit: int = 20) -> list[dict[str, Any]]:
        count = max(1, min(limit, 100))
        async with self._worker._session_factory() as session:
            todos = await TodoService(session).list_pending(
                conversation_id=self._conversation_id, bot_id=self._bot_id, limit=count
            )
            return [todo.model_dump(mode="json") for todo in todos]

    async def complete(self, todo_id: str) -> dict[str, Any]:
        try:
            parsed = uuid.UUID(str(todo_id))
        except (ValueError, TypeError) as exc:
            raise AppError(
                ErrorCode.TOOL_VALIDATION_ERROR,
                "待办 ID 格式不合法",
                status_code=422,
            ) from exc
        async with self._worker._session_factory() as session:
            todo = await TodoService(session).complete(
                conversation_id=self._conversation_id, bot_id=self._bot_id, todo_id=parsed
            )
            return todo.model_dump(mode="json")


class _WorkerSkillCatalogReader:
    """为 `find_skills` 工具提供服务端扩展目录与内置工具的只读搜索能力。"""

    def __init__(self, settings: Settings, default_tools: ToolRegistry) -> None:
        self._settings = settings
        self._default_tools = default_tools

    async def search(
        self, *, query: str = "", include_builtin_tools: bool = True
    ) -> dict[str, Any]:
        catalog = get_extension_catalog(self._settings)
        q = query.strip().lower()

        def _hit(*fields: str) -> bool:
            if not q:
                return True
            return any(q in field.lower() for field in fields if field)

        skills_out: list[dict[str, Any]] = []
        seen_skills: set[str] = set()
        for skill in catalog.skills:
            if _hit(skill.id, skill.name, skill.description, " ".join(skill.tags)):
                seen_skills.add(skill.id)
                skills_out.append(
                    {
                        "id": skill.id,
                        "name": skill.name,
                        "description": skill.description,
                        "tags": skill.tags,
                        "source": skill.source,
                    }
                )
        for plugin in catalog.plugins:
            for skill in plugin.skills:
                if skill.id in seen_skills:
                    continue
                if _hit(skill.id, skill.name, skill.description, " ".join(skill.tags), plugin.name):
                    seen_skills.add(skill.id)
                    skills_out.append(
                        {
                            "id": skill.id,
                            "name": skill.name,
                            "description": skill.description,
                            "tags": skill.tags,
                            "source": "plugin",
                            "plugin_id": plugin.id,
                        }
                    )

        plugins_out = [
            {
                "id": p.id,
                "name": p.name,
                "version": p.version,
                "description": p.description,
                "skills_count": len(p.skills),
                "mcp_count": len(p.mcp_servers),
            }
            for p in catalog.plugins
            if _hit(p.id, p.name, p.description)
        ]
        mcp_out = [
            {
                "id": m.id,
                "name": m.name,
                "transport": m.transport,
            }
            for m in catalog.mcp_servers
            if _hit(m.id, m.name, m.transport)
        ]
        builtin_out = (
            [
                {"name": t.name, "description": t.description}
                for t in self._default_tools.all_tools()
                if _hit(t.name, t.description)
            ]
            if include_builtin_tools
            else []
        )
        return {
            "query": query,
            "skills": skills_out,
            "plugins": plugins_out,
            "mcp_servers": mcp_out,
            "builtin_tools": builtin_out,
        }


class AIRunWorker:
    def __init__(
        self,
        settings: Settings,
        queue: TaskQueue,
        *,
        providers: ProviderRegistry | None = None,
        session_factory: Any | None = None,
        event_relay: AIEventRelay | None = None,
        tools: ToolRegistry | None = None,
    ) -> None:
        self._settings = settings
        self._queue = queue
        self._providers = providers or ProviderRegistry(settings)
        self._session_factory = session_factory or get_sessionmaker()
        self._event_relay = event_relay
        self._secrets = AISecretBox(settings)
        self._tools = tools or get_default_tool_registry()
        self._loop_task: asyncio.Task[None] | None = None
        self._stopping = asyncio.Event()
        self._register_handler()

    def _register_handler(self) -> None:
        register = getattr(self._queue, "register", None)
        if register is None:
            raise RuntimeError("AI Worker 的 TaskQueue 不支持 register")
        register(AI_RUN_TASK, self._handle_task)

    async def start(self) -> None:
        if self._loop_task is not None:
            return
        await self._requeue_stale()
        self._stopping.clear()
        self._loop_task = asyncio.create_task(self._run_forever(), name="ai-run-dispatcher")

    async def stop(self) -> None:
        self._stopping.set()
        if self._loop_task is None:
            return
        self._loop_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await self._loop_task
        self._loop_task = None

    async def _requeue_stale(self) -> None:
        threshold = datetime.now(UTC) - timedelta(seconds=self._settings.ai_run_timeout_seconds * 2)
        async with self._session_factory() as session:
            count = await AIRunRepository(session).requeue_stale_running(older_than=threshold)
        if count:
            logger.warning("ai_runs_requeued_after_worker_restart", count=count)

    async def _run_forever(self) -> None:
        while not self._stopping.is_set():
            try:
                async with self._session_factory() as session:
                    run = await AIRunRepository(session).claim_next()
                if run is not None:
                    logger.info("ai_run_claimed", run_id=str(run.id), attempt=run.attempt)
                    await self._queue.enqueue(AI_RUN_TASK, {"run_id": str(run.id)})
                    continue
            except Exception:
                logger.exception("ai_worker_claim_failed")
            await asyncio.sleep(self._settings.ai_worker_poll_seconds)

    async def _handle_task(self, payload: dict[str, Any] | Any) -> None:
        await self.process(uuid.UUID(str(payload["run_id"])))

    async def process(self, run_id: uuid.UUID) -> None:
        state = await self._load_state(run_id)
        if state is None:
            return

        while True:
            try:
                result = await self._stream_run(state)
            except _RunCancelled as exc:
                await self._terminal(
                    state,
                    status="cancelled",
                    code=ErrorCode.CANCELLED,
                    message="AI 运行已取消",
                    partial=exc.partial,
                    clear_secrets=True,
                )
                return
            except _RunTimedOut as exc:
                if not exc.partial and await self._schedule_retry(
                    state, ErrorCode.PROVIDER_ERROR, "AI 运行超时"
                ):
                    continue
                await self._terminal(
                    state,
                    status="timed_out",
                    code=ErrorCode.PROVIDER_ERROR,
                    message="AI 运行超时",
                    partial=exc.partial,
                    clear_secrets=True,
                )
                return
            except _PartialProviderError as exc:
                await self._terminal(
                    state,
                    status="failed",
                    code=exc.error.code,
                    message=exc.error.message,
                    partial=exc.partial,
                    clear_secrets=False,
                )
                return
            except AppError as exc:
                if exc.retryable and await self._schedule_retry(state, exc.code, exc.message):
                    continue
                await self._terminal(
                    state,
                    status="failed",
                    code=exc.code,
                    message=exc.message,
                    partial="",
                    clear_secrets=False,
                )
                return
            except Exception:
                logger.exception("ai_run_failed", run_id=str(state.id))
                if await self._schedule_retry(state, ErrorCode.PROVIDER_ERROR, "AI 运行失败"):
                    continue
                await self._terminal(
                    state,
                    status="failed",
                    code=ErrorCode.PROVIDER_ERROR,
                    message="AI 运行失败",
                    partial="",
                    clear_secrets=False,
                )
                return
            else:
                await self._complete(state, result)
                return

    async def _load_state(self, run_id: uuid.UUID) -> _RunState | None:
        async with self._session_factory() as session:
            run = await AIRunRepository(session).get(run_id)
            if run is None or run.status != "running" or run.input_ciphertext is None:
                return None
            recipients = await ConversationService(session).get_user_member_ids(run.conversation_id)
            return _RunState(
                id=run.id,
                conversation_id=run.conversation_id,
                user_id=run.user_id,
                actor_type=run.actor_type,
                bot_id=run.bot_id,
                bot_name=run.bot_name,
                draft_id=run.draft_id,
                provider=run.provider,
                model=run.model,
                attempt=run.attempt,
                max_attempts=run.max_attempts,
                input_ciphertext=run.input_ciphertext,
                api_key_ciphertext=run.api_key_ciphertext,
                recipients=recipients,
                context_chars=run.context_chars,
            )

    async def _db_cancel_requested(self, run_id: uuid.UUID) -> bool:
        async with self._session_factory() as session:
            run = await AIRunRepository(session).get(run_id)
            if run is not None and run.cancel_requested:
                request_cancel(run_id)
                return True
        return False

    async def _stream_run(self, state: _RunState) -> _StreamResult:
        if is_cancel_requested(state.id):
            raise _RunCancelled
        stored = self._secrets.decrypt_json(state.input_ciphertext)
        raw_messages = stored.get("messages") or []
        if stored.get("context_source") == "bot_crypto":
            raw_messages = await self._load_bot_context(state, stored)

        # 解析 Bot 本地扩展（Plugins / Skills / MCP）
        resolved_ext = resolve_bot_extensions(
            stored.get("extensions"),
            get_extension_catalog(self._settings),
        )
        slash_tools, slash_prompt = _detect_slash_command_boost(raw_messages)
        combined_appendix = "\n\n".join(
            part for part in (resolved_ext.prompt_appendix, slash_prompt) if part
        )
        if combined_appendix:
            raw_messages = _merge_system_prompt(raw_messages, combined_appendix)

        api_key = (
            self._secrets.decrypt_text(state.api_key_ciphertext)
            if state.api_key_ciphertext
            else None
        )
        request = AIChatRequest(
            messages=raw_messages,
            model=state.model,
            temperature=stored.get("temperature"),
            stream=True,
        )
        tool_names = [str(name) for name in stored.get("tools") or []]
        if resolved_ext.extra_builtin_tools:
            tool_names = [*tool_names, *resolved_ext.extra_builtin_tools]
        if slash_tools:
            tool_names = [*tool_names, *slash_tools]
        registry = self._registry_for_tools(tool_names)

        if resolved_ext.mcp_servers:
            owner_is_superuser = bool(stored.get("owner_is_superuser", False))
            async with contextlib.AsyncExitStack() as stack:
                used_names = {tool.name for tool in registry.all_tools()}
                for server_spec, is_trusted in resolved_ext.mcp_servers:
                    try:
                        session = await stack.enter_async_context(
                            McpClientSession(
                                server_spec,
                                self._settings,
                                is_trusted_server_source=is_trusted,
                                owner_is_superuser=owner_is_superuser,
                            )
                        )
                        remote_tools = await session.list_tools()
                    except Exception as exc:
                        logger.warning(
                            "bot_mcp_server_unavailable",
                            run_id=str(state.id),
                            server_id=server_spec.id,
                            transport=server_spec.transport,
                            error=str(exc),
                        )
                        continue
                    for remote in remote_tools:
                        if len(registry.all_tools()) >= 64:
                            break
                        reg_name = make_mcp_tool_name(server_spec.id, remote.name, used_names)
                        registry.register(
                            McpToolAdapter(
                                registered_name=reg_name,
                                remote_tool=remote,
                                session=session,
                            )
                        )
                if registry.all_tools():
                    request.tools = registry.specs()
                    request.stream = False
                    return await self._tool_run(state, request, api_key, registry)
        elif registry.all_tools():
            request.tools = registry.specs()
            request.stream = False
            return await self._tool_run(state, request, api_key, registry)

        started = time.perf_counter()
        partial_parts: list[str] = []
        first_token_ms: int | None = None
        usage: AIUsageOut | None = None
        index = 0
        actual_provider = state.provider
        actual_model = state.model

        candidates = self._providers.candidates(state.provider)
        for candidate_index, provider in enumerate(candidates):
            candidate_request = request
            if provider.name != state.provider and provider.name == "ollama":
                candidate_request = request.model_copy(update={"model": None})
            iterator = provider.stream(candidate_request, api_key)
            try:
                async with asyncio.timeout(self._settings.ai_run_timeout_seconds):
                    while True:
                        timeout = (
                            self._settings.ai_first_token_timeout_seconds
                            if first_token_ms is None
                            else self._settings.ai_stream_idle_timeout_seconds
                        )
                        try:
                            chunk = await asyncio.wait_for(anext(iterator), timeout=timeout)
                        except StopAsyncIteration:
                            break
                        except TimeoutError as exc:
                            if first_token_ms is None and candidate_index + 1 < len(candidates):
                                raise _ProviderFallback from exc
                            raise _RunTimedOut("".join(partial_parts)) from exc

                        if is_cancel_requested(state.id) or (
                            index % 8 == 0 and await self._db_cancel_requested(state.id)
                        ):
                            raise _RunCancelled("".join(partial_parts))
                        if chunk.usage is not None:
                            usage = chunk.usage
                        if not chunk.content:
                            continue
                        if first_token_ms is None:
                            first_token_ms = int((time.perf_counter() - started) * 1000)
                            actual_provider = provider.name
                            actual_model = (
                                (provider.name == "ollama" and self._settings.ai_ollama_model)
                                or candidate_request.model
                                or self._settings.ai_default_model
                            )
                        partial_parts.append(chunk.content)
                        await self._publish(
                            DomainEvent(
                                event_type=EVENT_AI_DELTA,
                                payload=AIDeltaPayload(
                                    run_id=state.id,
                                    conversation_id=state.conversation_id,
                                    draft_id=state.draft_id,
                                    bot_id=state.bot_id or AI_PRINCIPAL_ID,
                                    index=index,
                                    chunk=chunk.content,
                                    recipient_ids=state.recipients,
                                ),
                            )
                        )
                        index += 1
            except _ProviderFallback:
                continue
            except TimeoutError as exc:
                partial = "".join(partial_parts)
                if partial:
                    raise _RunTimedOut(partial) from exc
                if candidate_index + 1 < len(candidates):
                    continue
                raise _RunTimedOut from exc
            except AppError as exc:
                partial = "".join(partial_parts)
                if partial:
                    raise _PartialProviderError(exc, partial) from exc
                if first_token_ms is None and candidate_index + 1 < len(candidates):
                    continue
                raise
            finally:
                close = getattr(iterator, "aclose", None)
                if close is not None:
                    await close()
            break

        content = "".join(partial_parts)
        if not content.strip():
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "AI 服务返回了空回复",
                status_code=502,
                retryable=True,
                detail={"reason": "empty_content"},
            )
        return _StreamResult(
            content=content,
            provider=actual_provider,
            model=actual_model,
            first_token_ms=first_token_ms,
            elapsed_ms=int((time.perf_counter() - started) * 1000),
            usage=usage,
        )

    async def _tool_run(
        self,
        state: _RunState,
        request: AIChatRequest,
        api_key: str | None,
        registry: ToolRegistry,
    ) -> _StreamResult:
        """带工具的运行不流式：执行工具循环后返回最终文本。"""
        started = time.perf_counter()
        runner = ToolCallRunner(registry, self._settings)
        provider = self._providers.build(state.provider)
        context = self._build_tool_context(state)
        out = await runner.run(request, api_key, provider, context)
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        return _StreamResult(
            content=out.content,
            provider=provider.name,
            model=out.model or state.model,
            first_token_ms=elapsed_ms,
            elapsed_ms=elapsed_ms,
            usage=out.usage,
        )

    def _registry_for_tools(self, names: list[str]) -> ToolRegistry:
        """按 Bot 配置的工具名构建注册表：只包含「已授权（配置）且已注册」的工具。

        未注册的工具名会被跳过并告警——模型永远不会拿到它们的定义，也就无法调用，
        从而保证不允许执行任何未经注册或未获授权的工具。
        """
        allowed = {name.strip() for name in names if name.strip()}
        if not allowed:
            return ToolRegistry()
        tools = [tool for tool in self._tools.all_tools() if tool.name in allowed]
        missing = allowed - {tool.name for tool in tools}
        if missing:
            logger.warning("ai_tool_not_registered", missing=sorted(missing))
        return ToolRegistry(tools)

    def _build_tool_context(self, state: _RunState) -> ToolContext:
        """组装带权限约束的工具上下文。

        会话读取与待办读写能力只对 Bot 运行开放，且被对应的句柄固定在当前
        run 的 conversation_id / bot_id 上——工具无法读取或操作其它会话。
        """
        bot_id = state.bot_id
        conversation = (
            _BotConversationReader(self, state.conversation_id, bot_id)
            if bot_id is not None
            else None
        )
        todos = (
            _BotTodoAccessor(self, state.conversation_id, bot_id) if bot_id is not None else None
        )
        return ToolContext(
            conversation_id=state.conversation_id,
            run_id=state.id,
            actor_type=state.actor_type,
            user_id=state.user_id,
            bot_id=state.bot_id,
            conversation=conversation,
            todos=todos,
            skills=_WorkerSkillCatalogReader(self._settings, self._tools),
        )

    async def _schedule_retry(
        self,
        state: _RunState,
        code: str,
        message: str,
    ) -> bool:
        if is_cancel_requested(state.id) or state.attempt >= state.max_attempts:
            return False
        state.attempt += 1
        state.first_token_ms = None
        state.elapsed_ms = None
        state.tokens_in = None
        state.tokens_out = None
        async with self._session_factory() as session:
            run = await AIRunRepository(session).get(state.id)
            if run is None or run.cancel_requested:
                return False
            run.status = "running"
            run.attempt = state.attempt
            run.first_token_ms = None
            run.elapsed_ms = None
            run.tokens_in = None
            run.tokens_out = None
            run.error_code = code
            run.error_message = message
            await session.commit()
        logger.info(
            "ai_run_retry_scheduled",
            run_id=str(state.id),
            attempt=state.attempt,
            max_attempts=state.max_attempts,
            code=code,
        )
        return True

    async def _terminal(
        self,
        state: _RunState,
        *,
        status: str,
        code: str,
        message: str,
        partial: str,
        clear_secrets: bool,
    ) -> None:
        async with self._session_factory() as session:
            run = await AIRunRepository(session).get(state.id)
            if run is None:
                return
            run.status = status
            run.attempt = state.attempt
            run.error_code = code
            run.error_message = message
            run.finished_at = datetime.now(UTC)
            if clear_secrets:
                run.input_ciphertext = None
                run.api_key_ciphertext = None
            await session.commit()
        clear_cancel(state.id)
        logger.info(
            "ai_run_terminal",
            run_id=str(state.id),
            status=status,
            code=code,
            attempt=state.attempt,
        )
        await self._publish(
            DomainEvent(
                event_type=EVENT_AI_FAILED,
                payload=AIFailedPayload(
                    run_id=state.id,
                    conversation_id=state.conversation_id,
                    draft_id=state.draft_id,
                    error_code=code,
                    error_message=message,
                    retryable=state.attempt >= state.max_attempts,
                    partial=partial or None,
                    attempt=state.attempt,
                    recipient_ids=state.recipients,
                ),
            )
        )

    async def _complete(self, state: _RunState, result: _StreamResult) -> None:
        async with self._session_factory() as session:
            run = await AIRunRepository(session).get(state.id)
            if run is None:
                return
            tokens_in = (
                result.usage.prompt_tokens
                if result.usage is not None
                else max(1, state.context_chars // 4)
            )
            tokens_out = (
                result.usage.completion_tokens
                if result.usage is not None
                else max(1, len(result.content) // 4)
            )
            user = (
                await UserService(session).find_by_id(state.user_id)
                if state.user_id is not None
                else None
            )
            if user is not None:
                try:
                    _usage_record, over_quota = await UsageService(
                        session, self._settings
                    ).record_actual_and_check_quota(
                        user=user,
                        prompt_tokens=tokens_in,
                        completion_tokens=tokens_out,
                        bot_id=state.bot_id or AI_PRINCIPAL_ID,
                        conversation_id=state.conversation_id,
                        run_id=state.id,
                        provider=result.provider,
                        model=result.model,
                    )
                except AppError as exc:
                    await session.rollback()
                    await self._terminal(
                        state,
                        status="failed",
                        code=exc.code,
                        message=exc.message,
                        partial="",
                        clear_secrets=True,
                    )
                    return
                if over_quota:
                    # 本次实际消耗已无条件落库记账；标记 run 失败且不回传生成内容，防止白嫖
                    run.status = "failed"
                    run.attempt = state.attempt
                    run.provider = result.provider
                    run.model = result.model
                    run.tokens_in = tokens_in
                    run.tokens_out = tokens_out
                    run.error_code = ErrorCode.QUOTA_EXCEEDED
                    run.error_message = "本月 AI token 配额不足"
                    run.finished_at = datetime.now(UTC)
                    run.input_ciphertext = None
                    run.api_key_ciphertext = None
                    await session.commit()
                    clear_cancel(state.id)
                    await self._publish(
                        DomainEvent(
                            event_type=EVENT_AI_FAILED,
                            payload=AIFailedPayload(
                                run_id=state.id,
                                conversation_id=state.conversation_id,
                                draft_id=state.draft_id,
                                error_code=ErrorCode.QUOTA_EXCEEDED,
                                error_message="本月 AI token 配额不足",
                                partial="",
                                recipient_ids=state.recipients,
                            ),
                        )
                    )
                    return
            run.status = "awaiting_finalize"
            run.attempt = state.attempt
            run.provider = result.provider
            run.model = result.model
            run.first_token_ms = result.first_token_ms
            run.elapsed_ms = result.elapsed_ms
            run.tokens_in = tokens_in
            run.tokens_out = tokens_out
            run.error_code = None
            run.error_message = None
            run.input_ciphertext = None
            run.api_key_ciphertext = None
            await session.commit()
        clear_cancel(state.id)
        if await self._try_auto_finalize(state, result):
            return
        await self._publish(
            DomainEvent(
                event_type=EVENT_AI_FINALIZE_REQUIRED,
                payload=AIFinalizeRequiredPayload(
                    run_id=state.id,
                    conversation_id=state.conversation_id,
                    draft_id=state.draft_id,
                    provider=result.provider,
                    model=result.model,
                    content=result.content,
                    actor_type=state.actor_type,
                    bot_id=state.bot_id,
                    bot_name=state.bot_name,
                    recipient_ids=state.recipients,
                ),
            )
        )
        logger.info(
            "ai_run_awaiting_finalize",
            run_id=str(state.id),
            provider=result.provider,
            model=result.model,
            first_token_ms=result.first_token_ms,
            elapsed_ms=result.elapsed_ms,
        )

    async def _load_bot_context(
        self, state: _RunState, stored: dict[str, Any]
    ) -> list[dict[str, Any]]:
        """Bot 运行未自带明文上下文时，用 Bot 加密适配器解密会话密文。"""
        if state.bot_id is None:
            raise AppError(
                ErrorCode.BOT_CONTEXT_UNAVAILABLE,
                "Bot 运行缺少 bot_id，无法解密上下文",
                status_code=409,
            )
        limit = int(stored.get("context_limit") or self._settings.ai_context_max_messages)
        messages = await self._decrypt_bot_messages(
            conversation_id=state.conversation_id, bot_id=state.bot_id, limit=limit
        )
        if not messages:
            raise AppError(
                ErrorCode.BOT_CONTEXT_UNAVAILABLE,
                "Bot 无法解密会话上下文（未配置 Bot 密钥或格式不支持）",
                status_code=409,
            )
        request_payload = AIRunCreateRequest(
            messages=messages,
            system_prompt=stored.get("system_prompt"),
            model=state.model,
            temperature=stored.get("temperature"),
        )
        request, context_messages, context_chars = AIContextBuilder(self._settings).build(
            request_payload
        )
        state.context_chars = context_chars
        async with self._session_factory() as session:
            run = await AIRunRepository(session).get(state.id)
            if run is not None:
                run.context_messages = context_messages
                run.context_chars = context_chars
                await session.commit()
        return [message.model_dump(mode="json") for message in request.messages]

    async def _decrypt_bot_messages(
        self, *, conversation_id: uuid.UUID, bot_id: uuid.UUID, limit: int
    ) -> list[AIRunMessage]:
        """拉取并解密 Bot 可读的最近消息（只服务 Bot 上下文与工具读取）。

        复用 ``list_recent_for_bot`` + Bot 加密适配器：会话与 Bot 都由调用方
        固定，工具无法指定其它会话；解密能力受 Bot 成员资格与信封接收者约束。
        """
        async with self._session_factory() as session:
            recent = await MessageService(session, self._settings).list_recent_for_bot(
                conversation_id=conversation_id, limit=limit
            )
        items = [
            BotContextItem(
                message_id=message.id,
                sender_type=message.sender_type,
                sender_id=message.sender_id,
                kind=message.kind,
                envelope=message.content,
                created_at=message.created_at,
            )
            for message in recent
            if message.id is not None
        ]
        messages = await get_bot_crypto().decrypt_context(
            bot_id=bot_id,
            conversation_id=conversation_id,
            items=items,
        )
        return messages or []

    async def _try_auto_finalize(self, state: _RunState, result: _StreamResult) -> bool:
        """Bot 运行：拿到加密信封后服务端定稿。

        返回 True 表示已进入终态（completed / failed）；返回 False 表示非 Bot 运行，
        交由客户端定稿流程。Bot **始终**由服务端定稿（不依赖 `ai_bot_auto_finalize`），
        回复加密失败时任务明确失败，不回退到客户端定稿。
        """
        if state.actor_type != "bot" or state.bot_id is None:
            return False
        envelope = None
        try:
            envelope = await get_bot_crypto().encrypt_reply(
                bot_id=state.bot_id,
                conversation_id=state.conversation_id,
                plaintext=result.content,
            )
        except Exception:
            logger.exception("ai_bot_encrypt_reply_failed", run_id=str(state.id))
        if envelope is None:
            await self._terminal(
                state,
                status="failed",
                code=ErrorCode.BOT_REPLY_ENCRYPT_FAILED,
                message="Bot 回复加密失败（缺少 Bot 密钥或成员公钥不可用）",
                partial=result.content,
                clear_secrets=True,
            )
            return True
        try:
            from app.modules.ai.schemas import AIRunFinalizeRequest
            from app.modules.ai.service import AIRunService

            async with self._session_factory() as session:
                await AIRunService(session, self._settings).finalize_as_bot(
                    run_id=state.id,
                    payload=AIRunFinalizeRequest(
                        client_msg_id=f"bot-{state.id.hex[:16]}",
                        content=envelope,
                    ),
                )
        except Exception:
            logger.exception("ai_bot_auto_finalize_failed", run_id=str(state.id))
            await self._terminal(
                state,
                status="failed",
                code=ErrorCode.BOT_FINALIZE_FAILED,
                message="Bot 服务端定稿失败",
                partial=result.content,
                clear_secrets=True,
            )
            return True
        logger.info("ai_bot_auto_finalized", run_id=str(state.id), bot_id=str(state.bot_id))
        return True

    async def _publish(self, event: DomainEvent) -> None:
        await get_event_bus().publish(event)
        if self._event_relay is not None:
            await self._event_relay.publish(event)


def _detect_slash_command_boost(raw_messages: list[Any]) -> tuple[list[str], str]:
    """根据最后一条用户消息中的 `/` 工具指令，自动挂载对应内置工具与执行指引。"""
    last_user_text = ""
    for item in reversed(raw_messages):
        if isinstance(item, dict) and item.get("role") == "user":
            last_user_text = str(item.get("content") or "")
            break
    if not last_user_text:
        return [], ""

    # 兼容群聊前缀 `[发言人]: /summarize ...`
    text = last_user_text.strip()
    if text.startswith("[") and "]: " in text:
        text = text.split("]: ", 1)[1].strip()
    if not text.startswith("/"):
        return [], ""

    cmd = text[1:].strip().split(None, 1)[0].lower() if text[1:].strip() else ""
    if cmd in {"summarize", "summary", "总结", "总结上文"}:
        return (
            ["summarize_conversation", "get_conversation_history"],
            "## 当前 `/` 工具指令：总结上文\n"
            "请调用 `summarize_conversation` 工具拉取当前群聊中所有人的近期发言（默认 50 条），"
            "覆盖群内每一位发言者的核心观点，按「核心议题与结论」「各成员发言要点」「待办与后续行动」输出总结。",
        )
    if cmd in {"find-skills", "find_skills", "skills", "技能"}:
        return (
            ["find_skills"],
            "## 当前 `/` 工具指令：find-skills\n"
            "请调用 `find_skills` 工具查询当前可用的 Skills、Plugins、MCP 服务与内置工具，"
            "按分类简洁呈现给用户。",
        )
    if cmd in {"todos", "todo", "待办"}:
        return (
            ["get_pending_todos", "create_todo", "complete_todo", "get_conversation_history"],
            "## 当前 `/` 工具指令：待办管理\n请优先调用待办工具查看/创建/完成当前会话的待办事项。",
        )
    if cmd in {"history", "历史", "回顾"}:
        return (
            ["get_conversation_history"],
            "## 当前 `/` 工具指令：历史记录\n"
            "请调用 `get_conversation_history` 查看近期聊天记录并回答。",
        )
    if cmd in {"time", "时间"}:
        return ["get_current_time"], ""
    if cmd in {"calc", "计算"}:
        return ["calculator"], ""
    return [], ""


def _merge_system_prompt(raw_messages: list[Any], appendix: str) -> list[Any]:
    """把已启用的 Skills / Plugins 指令拼入系统提示词（保持 32,000 字符安全上限）。"""
    text = appendix.strip()
    if not text:
        return raw_messages
    messages = list(raw_messages)
    if messages and isinstance(messages[0], dict) and messages[0].get("role") == "system":
        existing = str(messages[0].get("content") or "").strip()
        combined = f"{existing}\n\n{text}" if existing else text
        messages[0] = {**messages[0], "content": combined[:32_000]}
        return messages
    return [{"role": "system", "content": text[:32_000]}, *messages]
