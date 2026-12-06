"""网络拓扑接口集成测试（M4-VIZ）：鉴权、WS 连接可见、断开后清空。"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from tests.integration.test_realtime_ws import WSClient

API = "/api/v1"


async def _register(client: AsyncClient, name: str) -> dict[str, Any]:
    username = f"{name}{uuid.uuid4().hex[:6]}"
    response = await client.post(
        f"{API}/auth/register", json={"username": username, "password": "password123"}
    )
    assert response.status_code == 201, response.text
    payload: dict[str, Any] = response.json()
    payload["headers"] = {"Authorization": f"Bearer {payload['tokens']['access_token']}"}
    return payload


@pytest.mark.integration
async def test_network_overview_requires_auth(client: AsyncClient) -> None:
    response = await client.get(f"{API}/network/overview")
    assert response.status_code == 401


@pytest.mark.integration
async def test_network_overview_shows_ws_connection(app: Any, client: AsyncClient) -> None:
    user = await _register(client, "alice")

    async with WSClient(app, user["tokens"]["access_token"]) as ws:
        ws.send(
            {
                "v": 1,
                "id": f"ping-{uuid.uuid4().hex[:8]}",
                "type": "ping",
                "ts": 1767225600000,
                "data": {"nonce": "viz"},
            }
        )
        await ws.wait_for("pong")

        response = await client.get(f"{API}/network/overview", headers=user["headers"])
        assert response.status_code == 200, response.text
        body = response.json()

        assert body["server"]["tcp_enabled"] == app.state.settings.tcp_enabled
        assert body["total_connections"] >= 1
        assert body["ws_connections"] >= 1
        assert body["total_hosts"] >= 1
        connection = body["connections"][0]
        assert connection["transport"] == "ws"
        assert connection["user_id"] == user["user"]["id"]
        assert connection["peer_ip"] is not None
        assert connection["events_in"] >= 1
        assert connection["events_out"] >= 2  # auth.ok + pong

        host = body["hosts"][0]
        assert host["connections"] >= 1
        assert user["user"]["id"] in host["users"]

    # 断开后不再出现在快照里
    after = await client.get(f"{API}/network/overview", headers=user["headers"])
    assert after.status_code == 200
    assert after.json()["total_connections"] == 0
