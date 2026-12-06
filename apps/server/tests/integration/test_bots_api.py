"""Bot CRUD / 密钥托管 / 公钥分发 / 受控解密 集成测试（M2-BOT）。"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from httpx import AsyncClient

from app.core.db import get_sessionmaker
from app.core.e2ee import (
    EncryptRecipient,
    create_identity,
    encrypt_message,
    parse_public_key_bundle,
)
from app.core.errors import ForbiddenError
from app.modules.bots import Bot, BotService
from app.modules.bots.principal import BotPrincipalProvider
from app.modules.conversations import ConversationRepository
from app.modules.messages import MessageSendRequest, MessageService
from app.modules.users import UserService

API = "/api/v1"


async def _register(client: AsyncClient, username: str) -> dict[str, Any]:
    response = await client.post(
        f"{API}/auth/register", json={"username": username, "password": "password123"}
    )
    assert response.status_code == 201, response.text
    payload: dict[str, Any] = response.json()
    payload["headers"] = {"Authorization": f"Bearer {payload['tokens']['access_token']}"}
    return payload


async def _create_bot(
    client: AsyncClient, owner: dict[str, Any], name: str = "助手"
) -> tuple[uuid.UUID, str]:
    """创建 Bot，返回 (bot_id, 公钥包)。"""
    response = await client.post(f"{API}/bots", json={"name": name}, headers=owner["headers"])
    assert response.status_code == 201, response.text
    bot_id = uuid.UUID(response.json()["id"])
    pub = await client.get(f"{API}/bots/{bot_id}/public-key", headers=owner["headers"])
    assert pub.status_code == 200, pub.text
    return bot_id, pub.json()["public_key"]


@pytest.mark.integration
async def test_create_bot_and_public_key(client: AsyncClient) -> None:
    alice = await _register(client, "alicecrud")
    bob = await _register(client, "bobcrud")

    response = await client.post(
        f"{API}/bots",
        json={"name": "会议助手", "description": "整理纪要", "model": "deepseek-chat"},
        headers=alice["headers"],
    )
    assert response.status_code == 201, response.text
    bot = response.json()
    assert bot["name"] == "会议助手"
    assert bot["owner_id"] == alice["user"]["id"]
    assert bot["enabled"] is True
    # 对外响应不得含任何密钥材料
    blob = str(bot).lower()
    assert "seed" not in blob
    assert "encrypted" not in blob
    assert "public_key" not in blob

    # 公钥包可被任意登录用户拉取，且含 ML-KEM-768/1024
    pub = await client.get(f"{API}/bots/{bot['id']}/public-key", headers=bob["headers"])
    assert pub.status_code == 200
    data = pub.json()
    assert data["algorithm"] == "MULTI"
    bundle = parse_public_key_bundle(data["public_key"])
    assert {"ml-kem-768", "ml-kem-1024"} <= set(bundle)

    # 列表只含自己的 Bot
    listing = await client.get(f"{API}/bots", headers=bob["headers"])
    assert listing.json()["total"] == 0
    listing = await client.get(f"{API}/bots", headers=alice["headers"])
    assert listing.json()["total"] == 1


@pytest.mark.integration
async def test_bot_ownership_enforced(client: AsyncClient) -> None:
    alice = await _register(client, "aliceown")
    bob = await _register(client, "bobown")
    response = await client.post(f"{API}/bots", json={"name": "mine"}, headers=alice["headers"])
    bot_id = response.json()["id"]

    assert (await client.get(f"{API}/bots/{bot_id}", headers=bob["headers"])).status_code == 403
    assert (
        await client.patch(f"{API}/bots/{bot_id}", json={"name": "x"}, headers=bob["headers"])
    ).status_code == 403
    assert (await client.delete(f"{API}/bots/{bot_id}", headers=bob["headers"])).status_code == 403
    assert (
        await client.post(f"{API}/bots/{bot_id}/rotate-key", headers=bob["headers"])
    ).status_code == 403

    # owner 可用；更新生效
    updated = await client.patch(
        f"{API}/bots/{bot_id}", json={"name": "改名", "enabled": False}, headers=alice["headers"]
    )
    assert updated.status_code == 200
    assert updated.json()["name"] == "改名"
    assert updated.json()["enabled"] is False


@pytest.mark.integration
async def test_controlled_decrypt_and_rotation(client: AsyncClient, test_settings: Any) -> None:
    alice = await _register(client, "alicedec")
    bob = await _register(client, "bobdec")
    bot_id, pub_v1 = await _create_bot(client, alice)

    # 建会话（alice↔bob）并加入 bot 成员
    conv = await client.post(
        f"{API}/conversations",
        json={"type": "direct", "member_ids": [bob["user"]["id"]]},
        headers=alice["headers"],
    )
    conversation_id = uuid.UUID(conv.json()["id"])
    async with get_sessionmaker()() as session:
        await ConversationRepository(session).add_member(
            conversation_id=conversation_id,
            principal_type="bot",
            principal_id=bot_id,
            role="bot",
        )
        await session.commit()

    # alice 以 user principal 发消息，密文只加密给 bot（v1 公钥）
    envelope = encrypt_message(
        "hello bot v1", [EncryptRecipient(str(bot_id), pub_v1)], "ml-kem-768"
    )
    async with get_sessionmaker()() as session:
        user = await UserService(session).get_by_id(uuid.UUID(alice["user"]["id"]))
        outcome = await MessageService(session, test_settings).send(
            user=user,
            conversation_id=conversation_id,
            payload=MessageSendRequest(
                client_msg_id=uuid.uuid4().hex, kind="text", content=envelope
            ),
        )
    message_id = outcome.message.id

    # 受控解密成功
    async with get_sessionmaker()() as session:
        plaintext = await BotService(session, test_settings).decrypt_message_for_bot(
            bot_id, message_id
        )
    assert plaintext == "hello bot v1"

    # 轮换密钥：新公钥不同，历史消息仍可解密
    rotated = await client.post(f"{API}/bots/{bot_id}/rotate-key", headers=alice["headers"])
    assert rotated.status_code == 200
    assert rotated.json()["public_key"] != pub_v1

    async with get_sessionmaker()() as session:
        plaintext = await BotService(session, test_settings).decrypt_message_for_bot(
            bot_id, message_id
        )
    assert plaintext == "hello bot v1"


@pytest.mark.integration
async def test_decrypt_rejects_non_member_bot(client: AsyncClient, test_settings: Any) -> None:
    alice = await _register(client, "alicenm")
    bob = await _register(client, "bobnm")
    bot_id, pub = await _create_bot(client, alice)

    conv = await client.post(
        f"{API}/conversations",
        json={"type": "direct", "member_ids": [bob["user"]["id"]]},
        headers=alice["headers"],
    )
    conversation_id = uuid.UUID(conv.json()["id"])

    envelope = encrypt_message("x", [EncryptRecipient(str(bot_id), pub)], "ml-kem-768")
    async with get_sessionmaker()() as session:
        user = await UserService(session).get_by_id(uuid.UUID(alice["user"]["id"]))
        outcome = await MessageService(session, test_settings).send(
            user=user,
            conversation_id=conversation_id,
            payload=MessageSendRequest(content=envelope),
        )

    # bot 不是该会话成员 → 拒绝解密
    async with get_sessionmaker()() as session:
        with pytest.raises(ForbiddenError):
            await BotService(session, test_settings).decrypt_message_for_bot(
                bot_id, outcome.message.id
            )


@pytest.mark.integration
async def test_decrypt_rejects_non_recipient(client: AsyncClient, test_settings: Any) -> None:
    alice = await _register(client, "alicenr")
    bob = await _register(client, "bobnr")
    bot_id, _ = await _create_bot(client, alice)

    conv = await client.post(
        f"{API}/conversations",
        json={"type": "direct", "member_ids": [bob["user"]["id"]]},
        headers=alice["headers"],
    )
    conversation_id = uuid.UUID(conv.json()["id"])
    async with get_sessionmaker()() as session:
        await ConversationRepository(session).add_member(
            conversation_id=conversation_id,
            principal_type="bot",
            principal_id=bot_id,
            role="bot",
        )
        await session.commit()

    # 消息加密给一个与 bot 无关的接收者（bot 是成员但不是接收者）
    ghost = create_identity(["ml-kem-768"])
    envelope = encrypt_message(
        "x", [EncryptRecipient(str(uuid.uuid4()), ghost.public_key_bundle)], "ml-kem-768"
    )
    async with get_sessionmaker()() as session:
        user = await UserService(session).get_by_id(uuid.UUID(alice["user"]["id"]))
        outcome = await MessageService(session, test_settings).send(
            user=user,
            conversation_id=conversation_id,
            payload=MessageSendRequest(content=envelope),
        )

    async with get_sessionmaker()() as session:
        with pytest.raises(ForbiddenError, match="不是该消息的接收者"):
            await BotService(session, test_settings).decrypt_message_for_bot(
                bot_id, outcome.message.id
            )


@pytest.mark.integration
async def test_bot_tools_and_api_key_stored_encrypted(
    client: AsyncClient, test_settings: Any
) -> None:
    """工具配置可读写；API Key 加密落库、可解密还原、绝不通过接口返回。"""
    alice = await _register(client, "alicekey")

    response = await client.post(
        f"{API}/bots",
        json={
            "name": "带工具助手",
            "provider": "openai-compatible",
            "tools": ["get_conversation_history", "echo"],
            "api_key": "sk-bot-secret-123",
        },
        headers=alice["headers"],
    )
    assert response.status_code == 201, response.text
    bot = response.json()
    bot_id = uuid.UUID(bot["id"])
    assert bot["tools"] == ["get_conversation_history", "echo"]
    # 对外响应不含 api_key 字段，也不含明文
    assert "api_key" not in bot
    assert "sk-bot-secret-123" not in str(bot)

    async with get_sessionmaker()() as session:
        stored = await session.get(Bot, bot_id)
        assert stored.api_key_ciphertext is not None
        assert "sk-bot-secret-123" not in stored.api_key_ciphertext
        assert BotService(session, test_settings).decrypt_api_key(stored) == "sk-bot-secret-123"

    # 更新 tools / api_key
    updated = await client.patch(
        f"{API}/bots/{bot_id}",
        json={"tools": ["calculator"], "api_key": "sk-bot-new-456"},
        headers=alice["headers"],
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["tools"] == ["calculator"]
    assert "api_key" not in updated.json()

    async with get_sessionmaker()() as session:
        stored = await session.get(Bot, bot_id)
        assert stored.tools == ["calculator"]
        assert BotService(session, test_settings).decrypt_api_key(stored) == "sk-bot-new-456"

    # 列表/详情均不泄露 key
    detail = await client.get(f"{API}/bots/{bot_id}", headers=alice["headers"])
    assert "api_key" not in detail.json()
    listing = await client.get(f"{API}/bots", headers=alice["headers"])
    assert "sk-bot" not in str(listing.json())


@pytest.mark.integration
async def test_bot_principal_provider(client: AsyncClient) -> None:
    alice = await _register(client, "alicepp")
    bot_id, _ = await _create_bot(client, alice, name="会议助手")

    provider = BotPrincipalProvider()
    resolved = await provider.resolve([bot_id])
    assert resolved[bot_id].type == "bot"
    assert resolved[bot_id].display_name == "会议助手"
    assert await provider.exists(bot_id) is True
    assert await provider.exists(uuid.uuid4()) is False
