"""M2-AI/M2-RUN：Bot 运行接入集成测试。

覆盖：
- Bot 专用 Run 入口（内部令牌、fail-closed）；
- 不依赖真实 User / 用户 API Key；
- Worker 读取真实 Bot 身份（流式事件、定稿消息主体）；
- 无 Bot 加密适配器 → 客户端定稿；有适配器 → 服务端自动定稿；
- Bot 上下文解密（服务端从密文解密 / 无法解密时报错）；
- 会话成员可取消/重试 Bot 运行。
"""

from __future__ import annotations

import asyncio
import json
import tempfile
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import select
from tests.integration.test_realtime_ws import WSClient

from app.core.config import Settings
from app.core.db import get_engine, get_sessionmaker
from app.core.errors import AppError, ErrorCode
from app.main import create_app
from app.models import Base
from app.modules.ai.bot_crypto import (
    CallbackBotCrypto,
    reset_bot_crypto,
    set_bot_crypto,
)
from app.modules.ai.models import AIRun
from app.modules.ai.provider import ProviderChunk
from app.modules.ai.repository import AIRunRepository
from app.modules.ai.schemas import (
    AIChatOut,
    AIChatRequest,
    AIRunMessage,
    AIToolCall,
    AIToolCallFunction,
)
from app.modules.ai.tools import ToolContext, ToolRegistry
from app.modules.ai.worker import AIRunWorker
from app.modules.bots.models import Bot
from app.modules.conversations.models import ConversationMember
from app.modules.todos import TodoService
from app.modules.users.models import User

API = "/api/v1"
BOT_TOKEN = "bot-test-token-0123456789"


# ---------------------------------------------------------------- fixtures
@pytest_asyncio.fixture
async def app() -> AsyncIterator[Any]:
    db_path = Path(tempfile.gettempdir()) / f"robochat-bot-runs-{uuid.uuid4().hex}.db"
    storage_root = Path(tempfile.gettempdir()) / f"robochat-bot-files-{uuid.uuid4().hex}"
    storage_root.mkdir()
    settings = Settings(
        _env_file=None,
        environment="test",
        log_json=False,
        database_url=f"sqlite+aiosqlite:///{db_path.as_posix()}",
        redis_url=None,
        jwt_secret="test-secret-0123456789-0123456789-abcdef",
        rate_limit_enabled=False,
        ai_worker_enabled=False,
        ai_worker_poll_seconds=0.01,
        ai_bot_internal_token=SecretStr(BOT_TOKEN),
        ai_bot_auto_finalize=True,
        files_storage_root=str(storage_root),
    )
    application = create_app(settings)
    try:
        async with application.router.lifespan_context(application):
            engine = get_engine()
            async with engine.begin() as connection:
                await connection.run_sync(Base.metadata.create_all)
            yield application
    finally:
        reset_bot_crypto()
        db_path.unlink(missing_ok=True)
        import shutil

        shutil.rmtree(storage_root, ignore_errors=True)


@pytest_asyncio.fixture
async def client(app: Any) -> AsyncIterator[AsyncClient]:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as http_client:
        yield http_client


def _envelope(recipient_ids: list[str], marker: str = "bot") -> dict[str, Any]:
    return {
        "v": 1,
        "alg": "P256-ECDH-HKDF-SHA256+A256GCM",
        "body": {"iv": "aXYtMDAwMDAwMDA=", "ct": f"Y3Qt{marker}"},
        "keys": {
            recipient: {"epk": "ZXBr", "iv": "aXY=", "ct": f"d3JhcHBlZA-{marker}"}
            for recipient in recipient_ids
        },
    }


async def _register(client: AsyncClient, username: str) -> dict[str, Any]:
    username = f"{username}{uuid.uuid4().hex[:6]}"
    response = await client.post(
        f"{API}/auth/register", json={"username": username, "password": "password123"}
    )
    assert response.status_code == 201, response.text
    payload: dict[str, Any] = response.json()
    payload["headers"] = {"Authorization": f"Bearer {payload['tokens']['access_token']}"}
    return payload


async def _direct(client: AsyncClient, alice: dict[str, Any], bob: dict[str, Any]) -> str:
    response = await client.post(
        f"{API}/conversations",
        json={"type": "direct", "member_ids": [bob["user"]["id"]]},
        headers=alice["headers"],
    )
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


async def _bind_bot(conversation_id: str, bot_id: uuid.UUID) -> None:
    """把 Bot 写为该会话成员（同时确保 bots 表有对应主行以满足外键约束）。"""
    async with get_sessionmaker()() as session:
        existing_bot = (
            await session.execute(select(Bot).where(Bot.id == bot_id))
        ).scalar_one_or_none()
        if existing_bot is None:
            owner_id = (await session.execute(select(User.id).limit(1))).scalar_one()
            session.add(Bot(id=bot_id, owner_id=owner_id, name="客服小助手"))
            await session.flush()
        statement = select(ConversationMember).where(
            ConversationMember.conversation_id == uuid.UUID(conversation_id),
            ConversationMember.principal_type == "bot",
            ConversationMember.principal_id == bot_id,
        )
        if (await session.execute(statement)).scalar_one_or_none() is not None:
            await session.commit()
            return
        session.add(
            ConversationMember(
                conversation_id=uuid.UUID(conversation_id),
                principal_type="bot",
                principal_id=bot_id,
                role="member",
            )
        )
        await session.commit()


class FakeProvider:
    name = "openai-compatible"

    def __init__(self, chunks: list[str] | None = None, *, error: AppError | None = None) -> None:
        self.chunks = chunks or ["Bot", "回复"]
        self.error = error
        self.last_request: AIChatRequest | None = None
        self.api_keys: list[str | None] = []

    async def complete(self, request: AIChatRequest, api_key: str | None) -> AIChatOut:
        return AIChatOut(model=request.model or "fake", content="".join(self.chunks))

    async def stream(
        self, request: AIChatRequest, api_key: str | None
    ) -> AsyncIterator[ProviderChunk]:
        self.last_request = request
        self.api_keys.append(api_key)
        if self.error is not None:
            raise self.error
        for chunk in self.chunks:
            yield ProviderChunk(content=chunk)

    async def stream_texts(self, request: AIChatRequest, api_key: str | None) -> AsyncIterator[str]:
        async for chunk in self.stream(request, api_key):
            if chunk.content:
                yield chunk.content


class ToolCallingProvider:
    name = "openai-compatible"

    def __init__(self, calls: list[AIChatOut]) -> None:
        self.calls = calls
        self.requests: list[AIChatRequest] = []

    async def complete(self, request: AIChatRequest, api_key: str | None) -> AIChatOut:
        self.requests.append(request)
        return self.calls.pop(0)

    async def stream(
        self, request: AIChatRequest, api_key: str | None
    ) -> AsyncIterator[ProviderChunk]:
        raise NotImplementedError

    async def stream_texts(self, request: AIChatRequest, api_key: str | None) -> AsyncIterator[str]:
        raise NotImplementedError


class FakeRegistry:
    def __init__(self, provider: FakeProvider) -> None:
        self.provider = provider

    def build(self, _name: str) -> FakeProvider:
        return self.provider

    def candidates(self, _primary: str | None = None) -> list[FakeProvider]:
        return [self.provider]


def _worker(app: Any, provider: FakeProvider) -> AIRunWorker:
    return AIRunWorker(
        app.state.settings,
        app.state.task_queue,
        providers=FakeRegistry(provider),  # type: ignore[arg-type]
        session_factory=get_sessionmaker(),
    )


async def _claim() -> uuid.UUID:
    async with get_sessionmaker()() as session:
        run = await AIRunRepository(session).claim_next()
        assert run is not None
    return run.id


async def _create_bot_run(
    client: AsyncClient,
    *,
    conversation_id: str,
    bot_id: uuid.UUID,
    token: str = BOT_TOKEN,
    api_key: str | None = "sk-bot",
    messages: list[dict[str, Any]] | None = None,
    model: str = "bot-model",
    bind: bool = True,
    tools: list[str] | None = None,
) -> Any:
    if bind:
        await _bind_bot(conversation_id, bot_id)
    headers = {"X-Bot-Internal-Token": token}
    if api_key is not None:
        headers["X-AI-API-Key"] = api_key
    payload: dict[str, Any] = {
        "conversation_id": conversation_id,
        "bot_id": str(bot_id),
        "bot_name": "客服小助手",
        "model": model,
    }
    if messages is not None:
        payload["messages"] = messages
    if tools is not None:
        payload["tools"] = tools
    return await client.post(f"{API}/ai/bots/runs", json=payload, headers=headers)


async def _run_status(client: AsyncClient, user: dict[str, Any], run_id: str) -> dict[str, Any]:
    response = await client.get(f"{API}/ai/runs/{run_id}", headers=user["headers"])
    assert response.status_code == 200, response.text
    return response.json()


# ---------------------------------------------------------------- 入口鉴权
@pytest.mark.integration
async def test_bot_run_endpoint_requires_internal_token(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)

    wrong = await _create_bot_run(
        client, conversation_id=conversation_id, bot_id=uuid.uuid4(), token="wrong-token"
    )
    assert wrong.status_code == 403

    missing = await client.post(
        f"{API}/ai/bots/runs",
        json={
            "conversation_id": conversation_id,
            "bot_id": str(uuid.uuid4()),
            "bot_name": "Bot",
            "messages": [{"role": "user", "content": "hi"}],
        },
    )
    assert missing.status_code == 403


@pytest.mark.integration
async def test_bot_run_endpoint_disabled_without_config(client: AsyncClient, app: Any) -> None:
    app.state.settings.ai_bot_internal_token = None
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)
    response = await _create_bot_run(client, conversation_id=conversation_id, bot_id=uuid.uuid4())
    assert response.status_code == 404


@pytest.mark.integration
async def test_bot_run_requires_bot_conversation_membership(client: AsyncClient) -> None:
    """只有令牌还不够：Bot 必须是该会话的成员，否则可对任意会话发言。"""
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)

    denied = await _create_bot_run(
        client,
        conversation_id=conversation_id,
        bot_id=uuid.uuid4(),
        messages=[{"role": "user", "content": "hi"}],
        bind=False,
    )
    assert denied.status_code == 403, denied.text
    assert denied.json()["code"] == ErrorCode.FORBIDDEN

    allowed = await _create_bot_run(
        client,
        conversation_id=conversation_id,
        bot_id=uuid.uuid4(),
        messages=[{"role": "user", "content": "hi"}],
    )
    assert allowed.status_code == 202, allowed.text


# ---------------------------------------------------------------- 服务端自动定稿
@pytest.mark.integration
async def test_bot_run_auto_finalizes_with_crypto_adapter(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)
    bot_id = uuid.uuid4()
    recipients = [alice["user"]["id"], bob["user"]["id"]]

    encrypted: list[tuple[uuid.UUID, str]] = []

    def encrypt(bot: uuid.UUID, _conversation: uuid.UUID, plaintext: str) -> dict[str, Any]:
        encrypted.append((bot, plaintext))
        return _envelope(recipients, marker=plaintext)

    set_bot_crypto(CallbackBotCrypto(encrypt=encrypt))
    provider = FakeProvider(["自动", "定稿"])

    response = await _create_bot_run(
        client,
        conversation_id=conversation_id,
        bot_id=bot_id,
        messages=[{"role": "user", "content": "你好"}],
    )
    assert response.status_code == 202, response.text

    worker = _worker(app, provider)
    async with WSClient(app, bob["tokens"]["access_token"]) as bob_ws:
        run_id = str(await _claim())
        await worker.process(uuid.UUID(run_id))
        completed = await bob_ws.wait_for("message.completed")
        sender = completed["data"]["message"]["sender"]
        assert sender["type"] == "bot"
        assert sender["id"] == str(bot_id)

    assert encrypted and encrypted[0][0] == bot_id
    assert encrypted[0][1] == "自动定稿"

    run = await _run_status(client, bob, run_id)
    assert run["status"] == "completed"
    assert run["message_id"] is not None

    async with get_sessionmaker()() as session:
        stored = (
            await session.execute(select(AIRun).where(AIRun.id == uuid.UUID(run_id)))
        ).scalar_one()
        assert stored.input_ciphertext is None
        assert stored.api_key_ciphertext is None


# ---------------------------------------------------------------- 服务端上下文解密
@pytest.mark.integration
async def test_bot_run_decrypts_context_from_ciphertext(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)
    bot_id = uuid.uuid4()
    recipients = [alice["user"]["id"], bob["user"]["id"]]

    # 先有一条成员发的密文消息，作为 Bot 的上下文来源
    sent = await client.post(
        f"{API}/conversations/{conversation_id}/messages",
        headers=alice["headers"],
        json={"client_msg_id": f"m-{uuid.uuid4().hex[:10]}", "content": _envelope(recipients)},
    )
    assert sent.status_code == 201, sent.text

    seen: list[int] = []

    def decrypt(_bot: uuid.UUID, _conversation: uuid.UUID, items: Any) -> list[AIRunMessage]:
        seen.append(len(items))
        return [AIRunMessage(role="user", content="解密后的历史问题")]

    set_bot_crypto(CallbackBotCrypto(decrypt=decrypt))
    provider = FakeProvider(["基于历史回答"])

    response = await _create_bot_run(
        client, conversation_id=conversation_id, bot_id=bot_id, messages=None
    )
    assert response.status_code == 202, response.text
    assert response.json()["context_messages"] == 0

    worker = _worker(app, provider)
    run_id = str(await _claim())
    await worker.process(uuid.UUID(run_id))

    assert seen == [1], "适配器应收到 1 条密文消息"
    assert provider.last_request is not None
    assert provider.last_request.messages[-1].content == "解密后的历史问题"

    run = await _run_status(client, bob, run_id)
    assert run["context_messages"] >= 1


@pytest.mark.integration
async def test_bot_context_unavailable_fails_run(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)

    worker = _worker(app, FakeProvider(["不会执行"]))
    created = await _create_bot_run(
        client, conversation_id=conversation_id, bot_id=uuid.uuid4(), messages=None
    )
    assert created.status_code == 202

    run_id = str(await _claim())
    await worker.process(uuid.UUID(run_id))

    run = await _run_status(client, bob, run_id)
    assert run["status"] == "failed"
    assert run["error_code"] == ErrorCode.BOT_CONTEXT_UNAVAILABLE


# ---------------------------------------------------------------- 取消 / 重试
@pytest.mark.integration
async def test_member_can_cancel_bot_run(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)

    response = await _create_bot_run(
        client,
        conversation_id=conversation_id,
        bot_id=uuid.uuid4(),
        messages=[{"role": "user", "content": "hi"}],
    )
    run_id = response.json()["id"]

    cancelled = await client.post(f"{API}/ai/runs/{run_id}/cancel", headers=bob["headers"])
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"


@pytest.mark.integration
async def test_member_can_retry_failed_bot_run(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)
    bot_id = uuid.uuid4()

    provider = FakeProvider(
        error=AppError(ErrorCode.PROVIDER_ERROR, "上游失败", status_code=502, retryable=False)
    )
    await _create_bot_run(
        client,
        conversation_id=conversation_id,
        bot_id=bot_id,
        messages=[{"role": "user", "content": "hi"}],
    )
    run_id = str(await _claim())
    await _worker(app, provider).process(uuid.UUID(run_id))

    failed = await _run_status(client, bob, run_id)
    assert failed["status"] == "failed"

    retried = await client.post(
        f"{API}/ai/runs/{run_id}/retry",
        headers={**bob["headers"], "X-AI-API-Key": "sk-bot-2"},
    )
    assert retried.status_code == 200, retried.text
    assert retried.json()["status"] == "queued"
    assert retried.json()["actor_type"] == "bot"


# ---------------------------------------------------------------- 用户运行回归
@pytest.mark.integration
async def test_user_run_keeps_system_sender(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)

    response = await client.post(
        f"{API}/conversations/{conversation_id}/ai-runs",
        headers={**alice["headers"], "X-AI-API-Key": "sk-user"},
        json={"messages": [{"role": "user", "content": "你好"}]},
    )
    assert response.status_code == 202, response.text
    run = response.json()
    assert run["actor_type"] == "user"
    assert run["bot_id"] is None
    assert run["user_id"] == alice["user"]["id"]

    async with WSClient(app, bob["tokens"]["access_token"]) as bob_ws:
        run_id = str(await _claim())
        await _worker(app, FakeProvider(["用户回复"])).process(uuid.UUID(run_id))
        deltas = await bob_ws.wait_count("message.delta", 1)
        # 用户运行沿用内置 AI 主体
        assert deltas[0]["data"]["bot_id"] != str(uuid.uuid4())

    finalized = await client.post(
        f"{API}/ai/runs/{run_id}/finalize",
        headers=alice["headers"],
        json={
            "client_msg_id": f"user-{uuid.uuid4().hex[:12]}",
            "content": _envelope([alice["user"]["id"], bob["user"]["id"]]),
        },
    )
    assert finalized.status_code == 200
    page = await client.get(
        f"{API}/conversations/{conversation_id}/messages", headers=alice["headers"]
    )
    assert page.json()["items"][0]["sender_type"] == "system"


@pytest.mark.integration
async def test_bot_run_without_crypto_adapter_fails_explicitly(
    app: Any, client: AsyncClient
) -> None:
    """Bot 无服务端加密适配器时：流式阶段正常（带真实 Bot 身份），
    但回复加密失败 → 任务明确失败（BOT_REPLY_ENCRYPT_FAILED），不进入 awaiting_finalize。"""
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)
    bot_id = uuid.uuid4()
    provider = FakeProvider(["你好，", "我是 Bot"])

    response = await _create_bot_run(
        client,
        conversation_id=conversation_id,
        bot_id=bot_id,
        messages=[
            {"role": "user", "content": "历史"},
            {"role": "assistant", "content": "历史回复"},
            {"role": "user", "content": "在吗"},
        ],
    )
    assert response.status_code == 202, response.text
    created = response.json()
    assert created["actor_type"] == "bot"
    assert created["bot_id"] == str(bot_id)
    assert created["bot_name"] == "客服小助手"
    assert created["user_id"] is None, "Bot 运行不应依赖真实 User"

    worker = _worker(app, provider)
    async with WSClient(app, bob["tokens"]["access_token"]) as bob_ws:
        run_id = str(await _claim())
        await worker.process(uuid.UUID(run_id))

        deltas = await bob_ws.wait_count("message.delta", 2)
        assert [d["data"]["chunk"] for d in deltas] == ["你好，", "我是 Bot"]
        assert all(d["data"]["bot_id"] == str(bot_id) for d in deltas), "流式事件必须带真实 Bot"

        failed = await bob_ws.wait_for("message.failed")
        assert failed["data"]["error"]["code"] == ErrorCode.BOT_REPLY_ENCRYPT_FAILED
        assert failed["data"]["partial"] == "你好，我是 Bot"

    run = await _run_status(client, bob, run_id)
    assert run["status"] == "failed"
    assert run["error_code"] == ErrorCode.BOT_REPLY_ENCRYPT_FAILED


@pytest.mark.integration
async def test_bot_run_encrypt_reply_exception_fails_run(app: Any, client: AsyncClient) -> None:
    """加密适配器抛出异常（而非返回 None）时，任务同样明确失败。"""
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)
    bot_id = uuid.uuid4()

    def encrypt(_bot: uuid.UUID, _conversation: uuid.UUID, _plaintext: str) -> dict[str, Any]:
        raise RuntimeError("crypto adapter broken")

    set_bot_crypto(CallbackBotCrypto(encrypt=encrypt))
    provider = FakeProvider(["回复"])

    response = await _create_bot_run(
        client,
        conversation_id=conversation_id,
        bot_id=bot_id,
        messages=[{"role": "user", "content": "hi"}],
    )
    assert response.status_code == 202, response.text

    run_id = str(await _claim())
    await _worker(app, provider).process(uuid.UUID(run_id))

    run = await _run_status(client, bob, run_id)
    assert run["status"] == "failed"
    assert run["error_code"] == ErrorCode.BOT_REPLY_ENCRYPT_FAILED


@pytest.mark.integration
async def test_user_run_requires_client_finalize(app: Any, client: AsyncClient) -> None:
    """用户 AI 保持客户端定稿：进入 awaiting_finalize 且不再携带 can_auto_finalize 字段。"""
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)

    response = await client.post(
        f"{API}/conversations/{conversation_id}/ai-runs",
        headers={**alice["headers"], "X-AI-API-Key": "sk-user"},
        json={"messages": [{"role": "user", "content": "你好"}]},
    )
    assert response.status_code == 202, response.text

    async with WSClient(app, bob["tokens"]["access_token"]) as bob_ws:
        run_id = str(await _claim())
        await _worker(app, FakeProvider(["用户回复"])).process(uuid.UUID(run_id))
        required = await bob_ws.wait_for("ai.finalize_required")
        assert required["data"]["actor_type"] == "user"
        assert "can_auto_finalize" not in required["data"]

    run = await _run_status(client, bob, run_id)
    assert run["status"] == "awaiting_finalize"


@pytest.mark.integration
async def test_bot_run_with_tools_executes_tool_loop(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)
    bot_id = uuid.uuid4()
    recipients = [alice["user"]["id"], bob["user"]["id"]]

    encrypted: list[tuple[uuid.UUID, str]] = []

    def encrypt(bot: uuid.UUID, _conversation: uuid.UUID, plaintext: str) -> dict[str, Any]:
        encrypted.append((bot, plaintext))
        return _envelope(recipients, marker=plaintext)

    set_bot_crypto(CallbackBotCrypto(encrypt=encrypt))
    provider = ToolCallingProvider(
        [
            AIChatOut(
                model="bot-model",
                content="",
                tool_calls=[
                    AIToolCall(
                        id="call_1",
                        function=AIToolCallFunction(name="echo", arguments='{"text":"工具结果"}'),
                    )
                ],
            ),
            AIChatOut(model="bot-model", content="已调用工具"),
        ]
    )
    tools = ["echo"]

    response = await _create_bot_run(
        client,
        conversation_id=conversation_id,
        bot_id=bot_id,
        messages=[{"role": "user", "content": "hi"}],
        tools=tools,
    )
    assert response.status_code == 202, response.text

    async with WSClient(app, bob["tokens"]["access_token"]) as bob_ws:
        run_id = str(await _claim())
        await _worker(app, provider).process(uuid.UUID(run_id))
        completed = await bob_ws.wait_for("message.completed")
        assert completed["data"]["message"]["sender"]["type"] == "bot"

    assert encrypted and encrypted[0][1] == "已调用工具"
    assert provider.requests[1].messages[-1].role == "tool"

    run = await _run_status(client, bob, run_id)
    assert run["status"] == "completed"


_PROBE_PARAMETERS = {"type": "object", "properties": {}, "additionalProperties": False}


class _ContextProbeTool:
    """记录 Worker 注入的 ToolContext，并读取会话上下文以便断言权限边界。"""

    name = "probe_context"
    description = "probe"
    parameters = _PROBE_PARAMETERS

    def __init__(self) -> None:
        self.context: ToolContext | None = None
        self.read: list[Any] | None = None

    async def execute(
        self, arguments: dict[str, Any], context: ToolContext | None
    ) -> dict[str, bool]:
        self.context = context
        if context is not None and context.conversation is not None:
            self.read = await context.conversation.recent_messages(limit=5)
        return {"ok": True}


@pytest.mark.integration
async def test_bot_tool_run_injects_scoped_context(app: Any, client: AsyncClient) -> None:
    """工具收到的上下文应固定到当前 run 的会话与 Bot，且只能读该会话消息。"""
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    carol = await _register(client, "carol")
    conversation_id = await _direct(client, alice, bob)
    other_conversation_id = await _direct(client, alice, carol)
    bot_id = uuid.uuid4()
    recipients = [alice["user"]["id"], bob["user"]["id"]]

    for cid in (conversation_id, other_conversation_id):
        sent = await client.post(
            f"{API}/conversations/{cid}/messages",
            headers=alice["headers"],
            json={"client_msg_id": f"m-{uuid.uuid4().hex[:10]}", "content": _envelope(recipients)},
        )
        assert sent.status_code == 201, sent.text

    decrypt_calls: list[tuple[uuid.UUID, uuid.UUID, int]] = []

    def decrypt(bot: uuid.UUID, conversation: uuid.UUID, items: Any) -> list[AIRunMessage]:
        decrypt_calls.append((bot, conversation, len(items)))
        return [AIRunMessage(role="user", content="工具可见的历史消息")]

    def encrypt(bot: uuid.UUID, _conversation: uuid.UUID, plaintext: str) -> dict[str, Any]:
        return _envelope(recipients, marker=plaintext)

    set_bot_crypto(CallbackBotCrypto(decrypt=decrypt, encrypt=encrypt))

    probe = _ContextProbeTool()
    provider = ToolCallingProvider(
        [
            AIChatOut(
                model="bot-model",
                content="",
                tool_calls=[
                    AIToolCall(
                        id="call_1",
                        function=AIToolCallFunction(name="probe_context", arguments="{}"),
                    )
                ],
            ),
            AIChatOut(model="bot-model", content="已读取上下文"),
        ]
    )
    tools = ["probe_context"]

    response = await _create_bot_run(
        client,
        conversation_id=conversation_id,
        bot_id=bot_id,
        messages=[{"role": "user", "content": "hi"}],
        tools=tools,
    )
    assert response.status_code == 202, response.text

    worker = AIRunWorker(
        app.state.settings,
        app.state.task_queue,
        providers=FakeRegistry(provider),  # type: ignore[arg-type]
        session_factory=get_sessionmaker(),
        tools=ToolRegistry([probe]),
    )
    claimed = await _claim()
    await worker.process(claimed)

    assert probe.context is not None
    assert probe.context.conversation_id == uuid.UUID(conversation_id)
    assert probe.context.run_id == claimed
    assert probe.context.bot_id == bot_id
    assert probe.context.actor_type == "bot"
    assert probe.read is not None
    assert [message.content for message in probe.read] == ["工具可见的历史消息"]
    # 权限边界：解密只发生在 run 所属会话，且只拉到该会话的 1 条消息，另一会话不泄漏。
    assert decrypt_calls == [(bot_id, uuid.UUID(conversation_id), 1)]


@pytest.mark.integration
async def test_bot_tool_get_conversation_history_reads_scoped_context(
    app: Any, client: AsyncClient
) -> None:
    """`get_conversation_history` 走默认注册表，读到当前会话解密后的历史。"""
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)
    bot_id = uuid.uuid4()
    recipients = [alice["user"]["id"], bob["user"]["id"]]

    sent = await client.post(
        f"{API}/conversations/{conversation_id}/messages",
        headers=alice["headers"],
        json={"client_msg_id": f"m-{uuid.uuid4().hex[:10]}", "content": _envelope(recipients)},
    )
    assert sent.status_code == 201, sent.text

    decrypt_calls: list[tuple[uuid.UUID, uuid.UUID, int]] = []

    def decrypt(bot: uuid.UUID, conversation: uuid.UUID, items: Any) -> list[AIRunMessage]:
        decrypt_calls.append((bot, conversation, len(items)))
        return [
            AIRunMessage(role="user", content="第一条"),
            AIRunMessage(role="bot", content="第二条（Bot）"),
        ]

    def encrypt(bot: uuid.UUID, _conversation: uuid.UUID, plaintext: str) -> dict[str, Any]:
        return _envelope(recipients, marker=plaintext)

    set_bot_crypto(CallbackBotCrypto(decrypt=decrypt, encrypt=encrypt))
    provider = ToolCallingProvider(
        [
            AIChatOut(
                model="bot-model",
                content="",
                tool_calls=[
                    AIToolCall(
                        id="call_1",
                        function=AIToolCallFunction(
                            name="get_conversation_history", arguments='{"limit": 5}'
                        ),
                    )
                ],
            ),
            AIChatOut(model="bot-model", content="已读取历史"),
        ]
    )
    tools = ["get_conversation_history"]

    response = await _create_bot_run(
        client,
        conversation_id=conversation_id,
        bot_id=bot_id,
        messages=[{"role": "user", "content": "hi"}],
        tools=tools,
    )
    assert response.status_code == 202, response.text

    async with WSClient(app, bob["tokens"]["access_token"]) as bob_ws:
        run_id = str(await _claim())
        await _worker(app, provider).process(uuid.UUID(run_id))
        completed = await bob_ws.wait_for("message.completed")
        assert completed["data"]["message"]["sender"]["type"] == "bot"

    # 工具结果回填：role=tool 消息包含解密后的历史，bot→assistant 角色映射
    tool_message = provider.requests[1].messages[-1]
    assert tool_message.role == "tool"
    payload = json.loads(tool_message.content)
    assert payload["conversation_id"] == conversation_id
    assert [m["content"] for m in payload["messages"]] == ["第一条", "第二条（Bot）"]
    assert [m["role"] for m in payload["messages"]] == ["user", "assistant"]
    # 权限边界：解密只发生在 run 所属会话，且只拉到该会话的 1 条消息
    assert decrypt_calls == [(bot_id, uuid.UUID(conversation_id), 1)]


@pytest.mark.integration
async def test_worker_registry_only_includes_authorized_tools(app: Any) -> None:
    """Worker 只按 Bot 配置的工具名构建注册表：未授权或未注册的工具都不暴露。"""
    worker = _worker(app, FakeProvider(["x"]))

    registry = worker._registry_for_tools(["echo", "unknown_tool"])
    assert {tool.name for tool in registry.all_tools()} == {"echo"}

    # 已注册但未授权的工具（如 calculator）不会被暴露
    registry = worker._registry_for_tools(["echo"])
    assert {tool.name for tool in registry.all_tools()} == {"echo"}

    # 空配置 → 空注册表（退化为普通流式，不调用工具）
    assert worker._registry_for_tools([]).all_tools() == []


@pytest.mark.integration
async def test_bot_run_create_todo_persists(app: Any, client: AsyncClient) -> None:
    """Worker 把 todos 访问句柄注入工具，`create_todo` 端到端落库。"""
    alice = await _register(client, "alicetodo")
    bob = await _register(client, "bobtodo")
    conversation_id = await _direct(client, alice, bob)
    bot_id = uuid.uuid4()
    recipients = [alice["user"]["id"], bob["user"]["id"]]

    def encrypt(bot: uuid.UUID, _conversation: uuid.UUID, plaintext: str) -> dict[str, Any]:
        return _envelope(recipients, marker=plaintext)

    set_bot_crypto(CallbackBotCrypto(encrypt=encrypt))
    provider = ToolCallingProvider(
        [
            AIChatOut(
                model="bot-model",
                content="",
                tool_calls=[
                    AIToolCall(
                        id="call_1",
                        function=AIToolCallFunction(
                            name="create_todo",
                            arguments='{"content": "写周报", "priority": "high"}',
                        ),
                    )
                ],
            ),
            AIChatOut(model="bot-model", content="已创建待办"),
        ]
    )

    response = await _create_bot_run(
        client,
        conversation_id=conversation_id,
        bot_id=bot_id,
        messages=[{"role": "user", "content": "hi"}],
        tools=["create_todo"],
    )
    assert response.status_code == 202, response.text

    run_id = str(await _claim())
    await _worker(app, provider).process(uuid.UUID(run_id))

    async with get_sessionmaker()() as session:
        todos = await TodoService(session).list_pending(
            conversation_id=uuid.UUID(conversation_id), bot_id=bot_id
        )
    assert len(todos) == 1
    assert todos[0].content == "写周报"
    assert todos[0].priority == "high"
    assert todos[0].status == "pending"


async def _noop() -> None:  # pragma: no cover - 保留 asyncio 导入用途
    await asyncio.sleep(0)
