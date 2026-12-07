"""AI 直连接口与会话内 AI Run 服务。"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import AppError, ConflictError, ErrorCode, ForbiddenError, NotFoundError
from app.core.events import DomainEvent, get_event_bus
from app.modules.ai.bot import BotSpec
from app.modules.ai.context import AIContextBuilder
from app.modules.ai.control import clear_cancel, request_cancel
from app.modules.ai.events import (
    EVENT_AI_FAILED,
    EVENT_AI_FINALIZED,
    AIFailedPayload,
    AIFinalizedPayload,
)
from app.modules.ai.models import AIRun
from app.modules.ai.principal import AI_PRINCIPAL_ID, AI_PRINCIPAL_NAME
from app.modules.ai.provider import ProviderRegistry
from app.modules.ai.repository import AIRunRepository
from app.modules.ai.schemas import (
    AIChatOut,
    AIChatRequest,
    AIFeatureRequest,
    AIMessage,
    AIRunCreateRequest,
    AIRunFinalizeRequest,
    AIRunListOut,
    AIRunOut,
    AITool,
    BotRunCreateRequest,
    GroupSummaryOut,
    TodoExtractionOut,
    TodoItem,
)
from app.modules.ai.secrets import AISecretBox
from app.modules.ai.tools import ToolCallRunner, ToolRegistry, get_default_tool_registry
from app.modules.conversations import ConversationService
from app.modules.messages import MessageService
from app.modules.usage import UsageService
from app.modules.users import User, UserService


class AIChatService:
    """校验请求边界并调用 Provider；不持久化 API Key 或聊天正文。"""

    def __init__(
        self,
        settings: Settings,
        providers: ProviderRegistry | None = None,
        tools: ToolRegistry | None = None,
    ) -> None:
        self._settings = settings
        self._providers = providers or ProviderRegistry(settings)
        self._tools = tools or get_default_tool_registry()

    def _validate(self, request: AIChatRequest) -> None:
        if len(request.messages) > self._settings.ai_max_messages:
            raise AppError(
                ErrorCode.CONTEXT_TOO_LONG,
                f"单次对话最多携带 {self._settings.ai_max_messages} 条消息",
                status_code=422,
            )

    async def complete(self, request: AIChatRequest, api_key: str | None) -> AIChatOut:
        self._validate(request)
        provider = self._providers.build(self._settings.ai_provider)
        if request.tools:
            return await ToolCallRunner(self._tools, self._settings).run(request, api_key, provider)
        return await provider.complete(request, api_key)

    async def open_stream(
        self,
        request: AIChatRequest,
        api_key: str | None,
    ) -> AsyncIterator[str]:
        self._validate(request)
        provider = self._providers.build(self._settings.ai_provider)
        return provider.stream_texts(request, api_key)

    def list_tools(self) -> list[AITool]:
        return self._tools.specs()


_FEATURE_ROLE_MAP = {
    "system": "系统",
    "user": "用户",
    "assistant": "助手",
    "bot": "Bot",
}

_SUMMARY_PROMPT = (
    "你是群聊总结助手。请基于下面的聊天记录输出一个 JSON 对象，不要输出任何其他文字。"
    '字段为：{"summary": "一段式总结", "title": "简短标题", '
    '"key_points": ["要点1", "要点2"], "action_items": ["行动项1", "行动项2"]}。'
    "summary 必填；key_points 与 action_items 没有则为空数组。"
)

_TODO_PROMPT = (
    "你是待办事项提取助手。请从下面的聊天记录中提取明确的待办事项，只输出 JSON 对象，"
    "不要输出任何其他文字。字段为："
    '{"todos": [{"content": "事项内容", "assignee": "负责人或 null", '
    '"due": "截止时间或 null", "priority": "low|medium|high 或 null"}]}。'
    "没有待办则返回空数组。"
)


class AIFeatureService:
    """群聊总结与待办提取：用统一 Provider 调用 + 结构化 JSON 解析。"""

    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        providers: ProviderRegistry | None = None,
    ) -> None:
        self._session = session
        self._settings = settings
        self._providers = providers or ProviderRegistry(settings)
        self._conversations = ConversationService(session)

    async def summarize(
        self, *, user: User, payload: AIFeatureRequest, api_key: str | None
    ) -> GroupSummaryOut:
        return await self._run(
            user=user,
            payload=payload,
            api_key=api_key,
            prompt=_SUMMARY_PROMPT,
            parser=self._parse_summary,
        )

    async def extract_todos(
        self, *, user: User, payload: AIFeatureRequest, api_key: str | None
    ) -> TodoExtractionOut:
        return await self._run(
            user=user,
            payload=payload,
            api_key=api_key,
            prompt=_TODO_PROMPT,
            parser=self._parse_todos,
        )

    def _build_messages(self, payload: AIFeatureRequest, prompt: str) -> list[AIMessage]:
        """把聊天记录封装成单条 user 消息，并优先保留最近内容。"""
        records = [(raw, raw.content.strip()) for raw in payload.messages if raw.content.strip()]
        if not records:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                "聊天记录不能为空",
                status_code=422,
            )

        header = "聊天记录如下：\n"
        max_budget = min(
            32_000,
            self._settings.ai_context_max_chars - len(prompt) - len(header) - 2,
        )
        if max_budget <= 0:
            raise AppError(
                ErrorCode.CONTEXT_TOO_LONG,
                "上下文预算不足，无法生成结构化 AI 功能输入",
                status_code=422,
            )

        selected_reversed: list[str] = []
        used_chars = 0
        for raw, content in reversed(records):
            label = _FEATURE_ROLE_MAP.get(raw.role, "未知")
            prefix = f"{label}: "
            cost = len(prefix) + len(content) + 1
            remaining = max_budget - used_chars
            if cost > remaining:
                if not selected_reversed and remaining > len(prefix):
                    available = remaining - len(prefix) - 1
                    selected_reversed.append(f"{prefix}…{content[-available:]}")
                break
            selected_reversed.append(f"{prefix}{content}")
            used_chars += cost

        transcript = header + "\n".join(reversed(selected_reversed))
        return [
            AIMessage(role="system", content=prompt),
            AIMessage(role="user", content=transcript),
        ]

    async def _run(
        self,
        *,
        user: User,
        payload: AIFeatureRequest,
        api_key: str | None,
        prompt: str,
        parser: Any,
    ) -> Any:
        if payload.conversation_id is not None:
            await self._conversations.require_member(
                user=user, conversation_id=payload.conversation_id, action="message.read"
            )
        provider_name = payload.provider or self._settings.ai_provider
        self._providers.build(provider_name)
        if provider_name != "ollama" and not (api_key or "").strip():
            raise AppError(ErrorCode.PROVIDER_ERROR, "请先输入 AI API Key", status_code=400)

        request = AIChatRequest(
            messages=self._build_messages(payload, prompt),
            model=payload.model,
            temperature=payload.temperature,
            stream=False,
        )
        out = await self._providers.build(provider_name).complete(request, api_key)
        return parser(out.content)

    @staticmethod
    def _parse_json(content: str) -> dict[str, Any]:
        text = content.strip()
        if text.startswith("```"):
            text = text.strip("`")
            if text.startswith("json"):
                text = text[4:]
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError:
            start = text.find("{")
            end = text.rfind("}")
            if start == -1 or end == -1 or end <= start:
                raise AppError(
                    ErrorCode.AI_FEATURE_ERROR,
                    "模型没有返回合法的 JSON 对象",
                    status_code=502,
                ) from None
            try:
                parsed = json.loads(text[start : end + 1])
            except json.JSONDecodeError as exc:
                raise AppError(
                    ErrorCode.AI_FEATURE_ERROR,
                    "模型返回的 JSON 无法解析",
                    status_code=502,
                ) from exc
        if not isinstance(parsed, dict):
            raise AppError(ErrorCode.AI_FEATURE_ERROR, "模型返回的 JSON 不是对象", status_code=502)
        return parsed

    @classmethod
    def _parse_summary(cls, content: str) -> GroupSummaryOut:
        try:
            return GroupSummaryOut.model_validate(cls._parse_json(content))
        except AppError:
            raise
        except Exception as exc:
            raise AppError(
                ErrorCode.AI_FEATURE_ERROR, f"总结结果格式不合法: {exc}", status_code=502
            ) from exc

    @classmethod
    def _parse_todos(cls, content: str) -> TodoExtractionOut:
        try:
            data = cls._parse_json(content)
            raw_items = data.get("todos")
            if not isinstance(raw_items, list):
                raise AppError(
                    ErrorCode.AI_FEATURE_ERROR,
                    "待办结果缺少 todos 数组",
                    status_code=502,
                )
            items = [TodoItem.model_validate(item) for item in raw_items]
            return TodoExtractionOut(todos=items)
        except AppError:
            raise
        except Exception as exc:
            raise AppError(
                ErrorCode.AI_FEATURE_ERROR, f"待办结果格式不合法: {exc}", status_code=502
            ) from exc


class AIRunService:
    """创建、查询、取消、重试和定稿 AI Run。"""

    def __init__(self, session: AsyncSession, settings: Settings) -> None:
        self._session = session
        self._settings = settings
        self._repo = AIRunRepository(session)
        self._conversations = ConversationService(session)
        self._context = AIContextBuilder(settings)
        self._providers = ProviderRegistry(settings)
        self._secrets = AISecretBox(settings)

    async def start(
        self,
        *,
        user: User,
        conversation_id: uuid.UUID,
        payload: AIRunCreateRequest,
        api_key: str | None,
    ) -> AIRunOut:
        await self._conversations.require_member(
            user=user, conversation_id=conversation_id, action="message.send"
        )
        provider_name = payload.provider or self._settings.ai_provider
        self._providers.build(provider_name)  # 验证 provider 名称
        model = payload.model or (
            self._settings.ai_ollama_model
            if provider_name == "ollama"
            else self._settings.ai_default_model
        )
        key = (api_key or "").strip()
        if provider_name != "ollama" and not key:
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "请先输入 AI API Key",
                status_code=400,
            )

        # 配额预检：已用完直接 413，不再排队执行（M2-AI-7）
        await UsageService(self._session, self._settings).precheck_quota(user)

        request, context_messages, context_chars = self._context.build(payload)
        encrypted_input = self._secrets.encrypt_json(
            {
                "messages": [message.model_dump(mode="json") for message in request.messages],
                "model": model,
                "temperature": request.temperature,
            }
        )
        encrypted_key = self._secrets.encrypt_text(key) if key else None
        run = await self._repo.create(
            conversation_id=conversation_id,
            user_id=user.id,
            trigger_message_id=payload.trigger_message_id,
            provider=provider_name,
            model=model,
            draft_id=uuid.uuid4().hex,
            max_attempts=self._settings.ai_run_max_attempts,
            context_messages=context_messages,
            context_chars=context_chars,
            input_ciphertext=encrypted_input,
            api_key_ciphertext=encrypted_key,
        )
        await self._session.commit()
        return AIRunOut.model_validate(run)

    async def start_bot(
        self,
        *,
        bot: BotSpec,
        conversation_id: uuid.UUID,
        payload: BotRunCreateRequest,
        trigger_user_id: uuid.UUID | None = None,
    ) -> AIRunOut:
        """创建 Bot 运行：不依赖真实 User，也不需要用户 API Key。

        上下文有两种来源：
        - 调用方已解密：`payload.messages` 直接给出明文；
        - 服务端解密：不传 `messages`，由 Worker 借助 Bot 加密适配器
          （`bot_crypto.get_bot_crypto()`）从会话密文解密。
        """
        await self._conversations.require_active(conversation_id)
        if self._settings.ai_bot_require_conversation_membership:
            await self._conversations.require_bot_member(conversation_id, bot.bot_id)
        if trigger_user_id is not None:
            trigger_user = await UserService(self._session).find_by_id(trigger_user_id)
            if trigger_user is not None:
                await UsageService(self._session, self._settings).precheck_quota(trigger_user)
        provider_name = bot.provider or payload.provider or self._settings.ai_provider
        self._providers.build(provider_name)  # 验证 provider 名称
        model = (
            payload.model
            or bot.model
            or (
                self._settings.ai_ollama_model
                if provider_name == "ollama"
                else self._settings.ai_default_model
            )
        )
        key = (bot.api_key or "").strip()
        if provider_name != "ollama" and not key:
            raise AppError(
                ErrorCode.PROVIDER_ERROR,
                "Bot 未配置 AI API Key",
                status_code=400,
            )
        tools = payload.tools or bot.tools
        serialized_tools = list(tools) if tools is not None else []
        effective_temp = payload.temperature if payload.temperature is not None else bot.temperature

        if payload.messages is not None:
            request_payload = AIRunCreateRequest(
                messages=payload.messages,
                system_prompt=payload.system_prompt or bot.system_prompt,
                model=model,
                temperature=effective_temp,
                trigger_message_id=payload.trigger_message_id,
            )
            request, context_messages, context_chars = self._context.build(request_payload)
            stored: dict[str, object] = {
                "messages": [message.model_dump(mode="json") for message in request.messages],
                "model": model,
                "temperature": request.temperature,
                "context_source": "request",
                "tools": serialized_tools,
                "extensions": bot.extensions,
                "owner_is_superuser": bot.owner_is_superuser,
            }
        else:
            context_messages = 0
            context_chars = 0
            stored = {
                "messages": [],
                "model": model,
                "temperature": effective_temp,
                "context_source": "bot_crypto",
                "system_prompt": payload.system_prompt or bot.system_prompt,
                "context_limit": payload.context_limit,
                "tools": serialized_tools,
                "extensions": bot.extensions,
                "owner_is_superuser": bot.owner_is_superuser,
            }

        encrypted_input = self._secrets.encrypt_json(stored)
        encrypted_key = self._secrets.encrypt_text(key) if key else None
        run = await self._repo.create(
            conversation_id=conversation_id,
            user_id=trigger_user_id,
            trigger_message_id=payload.trigger_message_id,
            actor_type="bot",
            bot_id=bot.bot_id,
            bot_name=bot.display_name,
            provider=provider_name,
            model=model,
            draft_id=uuid.uuid4().hex,
            max_attempts=self._settings.ai_run_max_attempts,
            context_messages=context_messages,
            context_chars=context_chars,
            input_ciphertext=encrypted_input,
            api_key_ciphertext=encrypted_key,
        )
        await self._session.commit()
        return AIRunOut.model_validate(run)

    async def get_for_user(self, *, user: User, run_id: uuid.UUID) -> AIRunOut:
        run = await self._require_run_for_user(user=user, run_id=run_id)
        return AIRunOut.model_validate(run)

    async def list_for_conversation(
        self, *, user: User, conversation_id: uuid.UUID, limit: int = 50
    ) -> AIRunListOut:
        await self._conversations.require_member(
            user=user, conversation_id=conversation_id, action="message.read"
        )
        items = await self._repo.list_for_conversation(conversation_id, limit=limit)
        return AIRunListOut(
            items=[AIRunOut.model_validate(item) for item in items],
            total=len(items),
        )

    async def cancel(self, *, user: User, run_id: uuid.UUID) -> AIRunOut:
        run = await self._repo.get_locked(run_id)
        if run is None:
            raise NotFoundError("AI 运行不存在")
        if run.actor_type == "bot":
            await self._conversations.require_member(
                user=user, conversation_id=run.conversation_id, action="message.read"
            )
        elif run.user_id != user.id:
            raise ForbiddenError("只能取消自己发起的 AI 运行")
        await self._conversations.require_member(
            user=user, conversation_id=run.conversation_id, action="message.read"
        )
        if run.status in {"completed", "failed", "cancelled", "timed_out"}:
            return AIRunOut.model_validate(run)
        run.cancel_requested = True
        cancelled_while_queued = run.status == "queued"
        if cancelled_while_queued:
            run.status = "cancelled"
            run.error_code = ErrorCode.CANCELLED
            run.error_message = "AI 运行已取消"
            run.finished_at = datetime.now(UTC)
            run.input_ciphertext = None
            run.api_key_ciphertext = None
        else:
            request_cancel(run.id)
        await self._session.commit()
        if cancelled_while_queued:
            recipients = await self._conversations.get_user_member_ids(run.conversation_id)
            await get_event_bus().publish(
                DomainEvent(
                    event_type=EVENT_AI_FAILED,
                    payload=AIFailedPayload(
                        run_id=run.id,
                        conversation_id=run.conversation_id,
                        draft_id=run.draft_id,
                        error_code=ErrorCode.CANCELLED,
                        error_message="AI 运行已取消",
                        recipient_ids=recipients,
                    ),
                )
            )
        return AIRunOut.model_validate(run)

    async def retry(
        self,
        *,
        user: User,
        run_id: uuid.UUID,
        api_key: str | None,
    ) -> AIRunOut:
        run = await self._repo.get_locked(run_id)
        if run is None:
            raise NotFoundError("AI 运行不存在")
        if run.actor_type == "bot":
            await self._conversations.require_member(
                user=user, conversation_id=run.conversation_id, action="message.send"
            )
            if self._settings.ai_bot_require_conversation_membership and run.bot_id is not None:
                await self._conversations.require_bot_member(run.conversation_id, run.bot_id)
        else:
            if run.user_id != user.id:
                raise ForbiddenError("只能重试自己发起的 AI 运行")
            await self._conversations.require_member(
                user=user, conversation_id=run.conversation_id, action="message.send"
            )
        await UsageService(self._session, self._settings).precheck_quota(user)
        if run.status not in {"failed", "timed_out", "cancelled"}:
            raise ConflictError("只有失败、超时或取消的 AI 运行可以重试")
        if run.input_ciphertext is None:
            raise ConflictError("原运行上下文已被清理，请重新发起 AI 运行")
        # Bot 运行复用已托管的 provider 凭证（`api_key_ciphertext`），不要求用户重新输入；
        # 用户运行在非 ollama provider 下需要重新提交 API Key。
        if run.provider != "ollama" and run.actor_type != "bot":
            key = (api_key or "").strip()
            if not key:
                raise AppError(
                    ErrorCode.PROVIDER_ERROR,
                    "重试需要重新输入 AI API Key",
                    status_code=400,
                )
            run.api_key_ciphertext = self._secrets.encrypt_text(key)
        clear_cancel(run.id)
        run.status = "queued"
        run.cancel_requested = False
        run.attempt = 0
        run.finished_at = None
        run.error_code = None
        run.error_message = None
        await self._session.commit()
        return AIRunOut.model_validate(run)

    async def finalize(
        self,
        *,
        user: User,
        run_id: uuid.UUID,
        payload: AIRunFinalizeRequest,
    ) -> AIRunOut:
        run = await self._repo.get_locked(run_id)
        if run is None:
            raise NotFoundError("AI 运行不存在")
        if run.actor_type == "bot":
            # Bot 运行始终由服务端加密定稿，禁止任意客户端伪造 Bot 发言
            raise ForbiddenError("Bot 运行由服务端自动定稿，不允许客户端直接定稿")
        if run.user_id != user.id:
            raise ForbiddenError("只能定稿自己发起的 AI 运行")
        await self._conversations.require_member(
            user=user, conversation_id=run.conversation_id, action="message.send"
        )
        return await self._finalize_locked(run, payload)

    async def finalize_as_bot(
        self, *, run_id: uuid.UUID, payload: AIRunFinalizeRequest
    ) -> AIRunOut:
        """服务端 Bot 自动定稿：Worker 拿到 Bot 加密适配器产出的信封后调用。"""
        run = await self._repo.get_locked(run_id)
        if run is None:
            raise NotFoundError("AI 运行不存在")
        if run.actor_type != "bot" or run.bot_id is None:
            raise ConflictError("该运行不是 Bot 运行，不能服务端定稿")
        return await self._finalize_locked(run, payload)

    async def _finalize_locked(self, run: AIRun, payload: AIRunFinalizeRequest) -> AIRunOut:
        if run.message_id is not None:
            return AIRunOut.model_validate(run)
        if run.status not in {"awaiting_finalize", "failed", "cancelled", "timed_out"}:
            raise ConflictError("AI 运行尚未完成，不能定稿")
        if run.error_code == ErrorCode.QUOTA_EXCEEDED:
            raise ConflictError("AI 运行因配额不足失败，不允许定稿")

        prior_status = run.status
        message_status = "active" if prior_status == "awaiting_finalize" else "interrupted"
        sender_type, sender_id, sender_name = self._sender_for_run(run)
        ai_meta: dict[str, object] = {
            "run_id": str(run.id),
            "provider": run.provider,
            "model": run.model,
            "tokens_in": run.tokens_in,
            "tokens_out": run.tokens_out,
        }
        if run.bot_id is not None:
            ai_meta["actor_type"] = run.actor_type
            ai_meta["bot_id"] = str(run.bot_id)

        message = await MessageService(self._session, self._settings).append_principal_message(
            conversation_id=run.conversation_id,
            sender_type=sender_type,
            sender_id=sender_id,
            sender_display_name=sender_name,
            sender_avatar_url=None,
            client_msg_id=payload.client_msg_id,
            content=payload.content.model_dump(),
            status=message_status,
            metadata={"ai": ai_meta},
            ai_meta=ai_meta,
            read_by_user_id=run.user_id,
        )

        # MessageService 提交了消息；这里重新锁 run 并记录关联。
        reloaded = await self._repo.get_locked(run.id)
        if reloaded is None:  # pragma: no cover - 删除 run 与定稿并发
            raise NotFoundError("AI 运行不存在")
        run = reloaded
        run.message_id = message.id
        if run.status == "awaiting_finalize":
            run.status = "completed"
        run.finished_at = run.finished_at or datetime.now(UTC)
        run.input_ciphertext = None
        run.api_key_ciphertext = None
        await self._session.commit()
        recipients = await self._conversations.get_user_member_ids(run.conversation_id)
        await get_event_bus().publish(
            DomainEvent(
                event_type=EVENT_AI_FINALIZED,
                payload=AIFinalizedPayload(
                    run_id=run.id,
                    conversation_id=run.conversation_id,
                    draft_id=run.draft_id,
                    message_id=message.id,
                    seq=message.seq,
                    content=message.content,
                    status=message.status,
                    created_at=message.created_at,
                    ai=ai_meta,
                    sender_type=sender_type,
                    sender_id=sender_id,
                    sender_display_name=sender_name,
                    recipient_ids=recipients,
                ),
            )
        )
        return AIRunOut.model_validate(run)

    @staticmethod
    def _sender_for_run(run: AIRun) -> tuple[str, uuid.UUID, str]:
        """消息/事件的发送主体：用户运行沿用 system AI 主体，Bot 运行用真实 Bot。"""
        if run.actor_type == "bot" and run.bot_id is not None:
            return "bot", run.bot_id, run.bot_name or "Bot"
        return "system", AI_PRINCIPAL_ID, AI_PRINCIPAL_NAME

    async def _require_run_for_user(self, *, user: User, run_id: uuid.UUID) -> AIRun:
        run = await self._repo.get(run_id)
        if run is None:
            raise NotFoundError("AI 运行不存在")
        await self._conversations.require_member(
            user=user, conversation_id=run.conversation_id, action="message.read"
        )
        return run
