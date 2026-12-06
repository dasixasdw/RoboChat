"""Bot 触发与统一 Worker 运行记录集成测试（M2-BOT-3 / M2-RUN）。

适配统一 Worker 后的语义：
- 触发通过 `AIRunService.start_bot` 创建统一 `ai_runs` 记录（`queued`），由 Worker 轮询拾取；
- 幂等由 `(bot_id, trigger_message_id)` 唯一约束 + 投递前查重保证；
- 运行创建失败（缺 provider/api_key 等）不阻断消息主链路。
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from httpx import AsyncClient

import app.modules.bots.trigger as trigger_module
from app.core.db import get_sessionmaker
from app.core.events import DomainEvent
from app.modules.ai.models import AIRun
from app.modules.ai.repository import AIRunRepository
from app.modules.ai.secrets import AISecretBox
from app.modules.messages import EVENT_MESSAGE_CREATED, Mention, MessageCreatedPayload

API = "/api/v1"


def _envelope_v2() -> dict[str, Any]:
    return {
        "v": 2,
        "alg": "ML-KEM-768+HKDF-SHA256+AES-256-GCM",
        "body": {"iv": "aXYtMDAwMDAwMDA=", "ct": "Y3QtY2lwaGVy"},
        "keys": {"recipient": {"kem_ct": "a2VtLWN0", "iv": "aXY=", "ct": "d3JhcHBlZC0="}},
    }


async def _register(client: AsyncClient, username: str) -> dict[str, Any]:
    response = await client.post(
        f"{API}/auth/register", json={"username": username, "password": "password123"}
    )
    assert response.status_code == 201, response.text
    payload: dict[str, Any] = response.json()
    payload["headers"] = {"Authorization": f"Bearer {payload['tokens']['access_token']}"}
    return payload


async def _create_group(
    client: AsyncClient, owner: dict[str, Any], member_ids: list[str]
) -> uuid.UUID:
    response = await client.post(
        f"{API}/conversations",
        json={"type": "group", "title": "项目组", "member_ids": member_ids},
        headers=owner["headers"],
    )
    assert response.status_code == 201, response.text
    return uuid.UUID(response.json()["id"])


async def _create_bot(
    client: AsyncClient, owner: dict[str, Any], *, provider: str | None = "ollama"
) -> uuid.UUID:
    payload: dict[str, Any] = {"name": "助手"}
    if provider is not None:
        payload["provider"] = provider
    response = await client.post(f"{API}/bots", json=payload, headers=owner["headers"])
    assert response.status_code == 201, response.text
    return uuid.UUID(response.json()["id"])


async def _bind(
    client: AsyncClient,
    owner: dict[str, Any],
    conversation_id: uuid.UUID,
    bot_id: uuid.UUID,
    trigger: str = "mention",
) -> None:
    response = await client.post(
        f"{API}/conversations/{conversation_id}/bots/{bot_id}",
        json={"trigger": trigger},
        headers=owner["headers"],
    )
    assert response.status_code == 200, response.text


async def _runs(bot_id: uuid.UUID) -> list[AIRun]:
    async with get_sessionmaker()() as session:
        return await AIRunRepository(session).list_by_bot(bot_id)


@pytest.mark.integration
async def test_message_mention_triggers_bot_and_creates_run(
    app: Any, client: AsyncClient, test_settings: Any
) -> None:
    alice = await _register(client, "alicetrig")
    bob = await _register(client, "bobtrig")
    conversation_id = await _create_group(client, alice, [bob["user"]["id"]])
    bot_id = await _create_bot(client, alice)
    await _bind(client, alice, conversation_id, bot_id, trigger="mention")

    response = await client.post(
        f"{API}/conversations/{conversation_id}/messages",
        json={
            "client_msg_id": "trigger-msg-1",
            "kind": "text",
            "content": _envelope_v2(),
            "mentions": [{"principal_type": "bot", "principal_id": str(bot_id)}],
        },
        headers=alice["headers"],
    )
    assert response.status_code == 201, response.text
    message_id = uuid.UUID(response.json()["id"])

    runs = await _runs(bot_id)
    assert len(runs) == 1
    assert runs[0].bot_id == bot_id
    assert runs[0].conversation_id == conversation_id
    assert runs[0].trigger_message_id == message_id
    assert runs[0].status == "queued"
    # 触发用户归属：Bot 运行的 token 用量计入触发者配额（M3-USAGE）
    assert runs[0].user_id == uuid.UUID(alice["user"]["id"])


@pytest.mark.integration
async def test_non_mention_message_does_not_trigger(
    app: Any, client: AsyncClient, test_settings: Any
) -> None:
    alice = await _register(client, "alicenotrig")
    bob = await _register(client, "bobnotrig")
    conversation_id = await _create_group(client, alice, [bob["user"]["id"]])
    bot_id = await _create_bot(client, alice)
    await _bind(client, alice, conversation_id, bot_id, trigger="mention")

    response = await client.post(
        f"{API}/conversations/{conversation_id}/messages",
        json={"client_msg_id": "no-mention-1", "kind": "text", "content": _envelope_v2()},
        headers=alice["headers"],
    )
    assert response.status_code == 201, response.text

    assert await _runs(bot_id) == []


@pytest.mark.integration
async def test_trigger_idempotent_creates_run_once(
    app: Any, client: AsyncClient, test_settings: Any
) -> None:
    alice = await _register(client, "aliceidem")
    bob = await _register(client, "bobidem")
    conversation_id = await _create_group(client, alice, [bob["user"]["id"]])
    bot_id = await _create_bot(client, alice)
    await _bind(client, alice, conversation_id, bot_id, trigger="mention")

    response = await client.post(
        f"{API}/conversations/{conversation_id}/messages",
        json={
            "client_msg_id": "idem-msg-1",
            "kind": "text",
            "content": _envelope_v2(),
            "mentions": [{"principal_type": "bot", "principal_id": str(bot_id)}],
        },
        headers=alice["headers"],
    )
    assert response.status_code == 201, response.text
    message_id = uuid.UUID(response.json()["id"])

    assert len(await _runs(bot_id)) == 1

    # 重复的 message.created 事件（同 message_id）不应再建运行记录
    payload = MessageCreatedPayload(
        message_id=message_id,
        conversation_id=conversation_id,
        seq=1,
        sender_type="user",
        sender_id=uuid.UUID(alice["user"]["id"]),
        sender_display_name="alice",
        kind="text",
        content=_envelope_v2(),
        created_at=datetime.now(UTC),
        mentions=[Mention(principal_type="bot", principal_id=bot_id)],
    )
    await trigger_module._on_message_created(
        DomainEvent(event_type=EVENT_MESSAGE_CREATED, payload=payload)
    )

    runs = await _runs(bot_id)
    assert len(runs) == 1


@pytest.mark.integration
async def test_bot_message_does_not_trigger_other_bot(
    app: Any, client: AsyncClient, test_settings: Any
) -> None:
    """Bot A 发送的消息不产生任何 Bot 的 ai_runs（防自触发/循环）。"""
    alice = await _register(client, "alicebotloop")
    bob = await _register(client, "bobbotloop")
    conversation_id = await _create_group(client, alice, [bob["user"]["id"]])
    bot_a = await _create_bot(client, alice)
    bot_b = await _create_bot(client, alice)
    await _bind(client, alice, conversation_id, bot_a, trigger="all")
    await _bind(client, alice, conversation_id, bot_b, trigger="all")

    payload = MessageCreatedPayload(
        message_id=uuid.uuid4(),
        conversation_id=conversation_id,
        seq=1,
        sender_type="bot",
        sender_id=bot_a,
        sender_display_name="助手A",
        kind="text",
        content=_envelope_v2(),
        created_at=datetime.now(UTC),
    )
    await trigger_module._on_message_created(
        DomainEvent(event_type=EVENT_MESSAGE_CREATED, payload=payload)
    )

    assert await _runs(bot_a) == []
    assert await _runs(bot_b) == []


@pytest.mark.integration
async def test_bot_without_provider_does_not_break_message_send(
    app: Any, client: AsyncClient, test_settings: Any
) -> None:
    """Bot 缺 provider/api_key 时，运行创建失败不阻断消息主链路（消息仍 201）。"""
    alice = await _register(client, "alicenoprov")
    bob = await _register(client, "bobnoprov")
    conversation_id = await _create_group(client, alice, [bob["user"]["id"]])
    # 无 provider：start_bot 会因缺 api_key 失败（非 ollama），应被触发层捕获
    bot_id = await _create_bot(client, alice, provider=None)
    await _bind(client, alice, conversation_id, bot_id, trigger="all")

    response = await client.post(
        f"{API}/conversations/{conversation_id}/messages",
        json={"client_msg_id": "noprov-1", "kind": "text", "content": _envelope_v2()},
        headers=alice["headers"],
    )
    assert response.status_code == 201, response.text
    # 消息已正常入库，只是没产生运行记录
    assert await _runs(bot_id) == []


@pytest.mark.integration
async def test_trigger_passes_bot_tools_and_api_key(
    app: Any, client: AsyncClient, test_settings: Any
) -> None:
    """触发层把 Bot 配置的工具名与解密后的独立 API Key 透传给运行。"""
    alice = await _register(client, "alicetools")
    bob = await _register(client, "bobtools")
    conversation_id = await _create_group(client, alice, [bob["user"]["id"]])

    response = await client.post(
        f"{API}/bots",
        json={
            "name": "工具助手",
            "provider": "openai-compatible",
            "api_key": "sk-bot-trigger-key",
            "tools": ["get_conversation_history"],
        },
        headers=alice["headers"],
    )
    assert response.status_code == 201, response.text
    bot_id = uuid.UUID(response.json()["id"])
    await _bind(client, alice, conversation_id, bot_id, trigger="mention")

    response = await client.post(
        f"{API}/conversations/{conversation_id}/messages",
        json={
            "client_msg_id": "tools-trigger-1",
            "kind": "text",
            "content": _envelope_v2(),
            "mentions": [{"principal_type": "bot", "principal_id": str(bot_id)}],
        },
        headers=alice["headers"],
    )
    assert response.status_code == 201, response.text

    runs = await _runs(bot_id)
    assert len(runs) == 1
    secrets = AISecretBox(test_settings)
    stored = secrets.decrypt_json(runs[0].input_ciphertext)
    assert stored["tools"] == ["get_conversation_history"]
    assert secrets.decrypt_text(runs[0].api_key_ciphertext) == "sk-bot-trigger-key"


@pytest.mark.integration
async def test_bots_have_isolated_tool_configs(
    app: Any, client: AsyncClient, test_settings: Any
) -> None:
    """同一会话内不同 Bot 的工具配置互不影响。"""
    alice = await _register(client, "aliceiso")
    bob = await _register(client, "bobiso")
    conversation_id = await _create_group(client, alice, [bob["user"]["id"]])

    async def make_bot(name: str, tools: list[str]) -> uuid.UUID:
        resp = await client.post(
            f"{API}/bots",
            json={"name": name, "provider": "ollama", "tools": tools},
            headers=alice["headers"],
        )
        assert resp.status_code == 201, resp.text
        return uuid.UUID(resp.json()["id"])

    bot_a = await make_bot("工具A", ["echo"])
    bot_b = await make_bot("工具B", ["calculator"])
    await _bind(client, alice, conversation_id, bot_a, trigger="all")
    await _bind(client, alice, conversation_id, bot_b, trigger="all")

    response = await client.post(
        f"{API}/conversations/{conversation_id}/messages",
        json={"client_msg_id": "iso-1", "kind": "text", "content": _envelope_v2()},
        headers=alice["headers"],
    )
    assert response.status_code == 201, response.text

    secrets = AISecretBox(test_settings)
    runs_a = await _runs(bot_a)
    runs_b = await _runs(bot_b)
    assert len(runs_a) == 1
    assert len(runs_b) == 1
    assert secrets.decrypt_json(runs_a[0].input_ciphertext)["tools"] == ["echo"]
    assert secrets.decrypt_json(runs_b[0].input_ciphertext)["tools"] == ["calculator"]
