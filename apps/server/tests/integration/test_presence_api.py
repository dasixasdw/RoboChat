"""在线状态接口与事件集成测试（M2-PRES-2/3）。

- 查询接口：自己 / 有共同会话 / 陌生人；
- 会话成员在线状态列表；
- WS 连接与断开触发 `presence.update`，只推给有共同会话的人。
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from tests.integration.test_realtime_ws import WSClient

API = "/api/v1"


def _frame(event_type: str, data: dict[str, Any]) -> dict[str, Any]:
    return {
        "v": 1,
        "id": f"{event_type}-{uuid.uuid4().hex[:8]}",
        "type": event_type,
        "ts": 1767225600000,
        "data": data,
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


@pytest.mark.integration
async def test_presence_query_self_and_shared(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    carol = await _register(client, "carol")
    await _direct(client, alice, bob)

    own = await client.get(f"{API}/users/{alice['user']['id']}/presence", headers=alice["headers"])
    assert own.status_code == 200
    assert own.json()["online"] is False

    shared = await client.get(f"{API}/users/{bob['user']['id']}/presence", headers=alice["headers"])
    assert shared.status_code == 200

    stranger = await client.get(
        f"{API}/users/{carol['user']['id']}/presence", headers=alice["headers"]
    )
    assert stranger.status_code == 403


@pytest.mark.integration
async def test_conversation_presence_lists_members(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct(client, alice, bob)

    response = await client.get(
        f"{API}/conversations/{conversation_id}/presence", headers=alice["headers"]
    )
    assert response.status_code == 200, response.text
    items = response.json()["items"]
    assert {item["user_id"] for item in items} == {alice["user"]["id"], bob["user"]["id"]}
    assert all(item["online"] is False for item in items)


@pytest.mark.integration
async def test_conversation_presence_requires_membership(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    carol = await _register(client, "carol")
    conversation_id = await _direct(client, alice, bob)

    response = await client.get(
        f"{API}/conversations/{conversation_id}/presence", headers=carol["headers"]
    )
    assert response.status_code in {403, 404}


@pytest.mark.integration
async def test_ws_connect_and_disconnect_broadcast_presence(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    await _direct(client, alice, bob)

    async with WSClient(app, alice["tokens"]["access_token"]) as alice_ws:
        async with WSClient(app, bob["tokens"]["access_token"]) as _bob_ws:
            online = await alice_ws.wait_for("presence.update")
            assert online["data"]["user_id"] == bob["user"]["id"]
            assert online["data"]["online"] is True

            # 在线状态可查询
            query = await client.get(
                f"{API}/users/{bob['user']['id']}/presence", headers=alice["headers"]
            )
            assert query.json()["online"] is True

        events = await alice_ws.wait_count("presence.update", 2)
        offline = events[1]
        assert offline["data"]["user_id"] == bob["user"]["id"]
        assert offline["data"]["online"] is False


@pytest.mark.integration
async def test_presence_not_broadcast_to_strangers(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    carol = await _register(client, "carol")
    await _direct(client, alice, bob)

    async with (
        WSClient(app, carol["tokens"]["access_token"]) as carol_ws,
        WSClient(app, bob["tokens"]["access_token"]),
    ):
        # 陌生人不该收到 bob 的 presence 事件：用 ping/pong 作为栅栏，随后确认无事件
        carol_ws.send(_frame("ping", {"nonce": "fence"}))
        await carol_ws.wait_for("pong")
        assert carol_ws.ws.of_type("presence.update") == []


@pytest.mark.integration
async def test_ping_refreshes_ttl(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    await _direct(client, alice, bob)

    async with WSClient(app, bob["tokens"]["access_token"]) as bob_ws:
        bob_ws.send(_frame("ping", {"nonce": "heartbeat"}))
        await bob_ws.wait_for("pong")
        record = await client.get(
            f"{API}/users/{bob['user']['id']}/presence", headers=bob["headers"]
        )
        assert record.json()["online"] is True


@pytest.mark.integration
async def test_peer_presence_list_scoped_to_communicated_users(
    app: Any, client: AsyncClient
) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    carol = await _register(client, "carol")
    stranger = await _register(client, "stranger")

    # 未登录拒绝
    unauth = await client.get(f"{API}/presence/peers")
    assert unauth.status_code == 401

    # 无会话时为空列表
    empty = await client.get(f"{API}/presence/peers", headers=alice["headers"])
    assert empty.status_code == 200, empty.text
    assert empty.json() == {"items": [], "online_count": 0, "total_count": 0}

    # alice 与 bob 建单聊，与 carol 建群聊；stranger 与 alice 无交集
    direct_id = await _direct(client, alice, bob)
    group_resp = await client.post(
        f"{API}/conversations",
        json={"type": "group", "title": "项目群", "member_ids": [carol["user"]["id"]]},
        headers=alice["headers"],
    )
    assert group_resp.status_code == 201, group_resp.text

    # 仅 bob 在线（stranger 也在线但不应出现在 alice 的列表中）
    async with (
        WSClient(app, bob["tokens"]["access_token"]),
        WSClient(app, stranger["tokens"]["access_token"]),
    ):
        resp = await client.get(f"{API}/presence/peers", headers=alice["headers"])
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert data["total_count"] == 2
        assert data["online_count"] == 1
        # 在线用户排在前面
        assert data["items"][0]["user_id"] == bob["user"]["id"]
        assert data["items"][0]["online"] is True
        assert data["items"][0]["direct_conversation_id"] == direct_id
        assert data["items"][1]["user_id"] == carol["user"]["id"]
        assert data["items"][1]["online"] is False
        assert data["items"][1]["direct_conversation_id"] is None
        assert stranger["user"]["id"] not in {item["user_id"] for item in data["items"]}
        assert alice["user"]["id"] not in {item["user_id"] for item in data["items"]}

        # online_only=true 只返回在线联系人，但保留 total_count / online_count
        only_online = await client.get(
            f"{API}/presence/peers",
            params={"online_only": "true"},
            headers=alice["headers"],
        )
        assert only_online.status_code == 200, only_online.text
        online_data = only_online.json()
        assert online_data["online_count"] == 1
        assert online_data["total_count"] == 2
        assert [item["user_id"] for item in online_data["items"]] == [bob["user"]["id"]]
