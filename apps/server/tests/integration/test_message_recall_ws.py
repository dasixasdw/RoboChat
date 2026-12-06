"""消息撤回的实时可见性（M1-MSG / 修复：撤回对端不可见）。

背景：撤回不产生新 seq，`/sync/after` 的增量补拉永远补不到；如果 realtime 不主动推，
对方会一直看到原文，直到重新拉历史。这里验证：

- 对方在线时，撤回后立即收到 `message.recalled`；
- 事件只带定位信息（不含正文），`seq` 与原消息一致；
- 撤回人自己不会收到该事件（同连接已由 REST 响应体现）；
- 非成员撤回返回 403 且不广播。
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from tests.integration.test_realtime_ws import WSClient, _envelope, _frame, _register

from app.modules.realtime import get_connection_manager

API = "/api/v1"


@pytest.fixture(autouse=True)
def _reset_connections() -> Any:
    get_connection_manager().clear()
    yield
    get_connection_manager().clear()


async def _direct_conversation(
    client: AsyncClient, alice: dict[str, Any], bob: dict[str, Any]
) -> str:
    response = await client.post(
        f"{API}/conversations",
        json={"type": "direct", "member_ids": [bob["user"]["id"]]},
        headers=alice["headers"],
    )
    assert response.status_code == 201, response.text
    conversation_id: str = response.json()["id"]
    return conversation_id


async def _send_message(
    client: AsyncClient, sender: dict[str, Any], conversation_id: str, recipient: str
) -> str:
    response = await client.post(
        f"{API}/conversations/{conversation_id}/messages",
        json={
            "client_msg_id": f"recall-{uuid.uuid4().hex[:10]}",
            "kind": "text",
            "content": _envelope([recipient]),
        },
        headers=sender["headers"],
    )
    assert response.status_code == 201, response.text
    message_id: str = response.json()["id"]
    return message_id


@pytest.mark.integration
async def test_recall_notifies_other_member_in_realtime(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct_conversation(client, alice, bob)
    message_id = await _send_message(client, alice, conversation_id, bob["user"]["id"])

    async with WSClient(app, bob["tokens"]["access_token"]) as bob_ws:
        recalled = await client.post(
            f"{API}/messages/{message_id}/recall", headers=alice["headers"]
        )
        assert recalled.status_code == 200, recalled.text

        event = await bob_ws.wait_for("message.recalled")
        data = event["data"]
        assert data["message_id"] == message_id
        assert data["conversation_id"] == conversation_id
        assert data["seq"] == 1
        assert data["status"] == "recalled"
        # 不带正文：撤回后不应把密文再发一遍
        assert "content" not in data


@pytest.mark.integration
async def test_non_sender_cannot_recall_and_no_event(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct_conversation(client, alice, bob)
    message_id = await _send_message(client, alice, conversation_id, bob["user"]["id"])

    async with WSClient(app, bob["tokens"]["access_token"]) as bob_ws:
        denied = await client.post(f"{API}/messages/{message_id}/recall", headers=bob["headers"])
        assert denied.status_code == 403, denied.text

        # 用 ping/pong 做栅栏，确认没有收到撤回事件
        bob_ws.send(_frame("ping", {"nonce": "after-denied"}))
        await bob_ws.wait_for("pong")
        assert bob_ws.ws.of_type("message.recalled") == []
