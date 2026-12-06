"""认证链路集成测试：真实 HTTP 栈 + SQLite（模型跨方言）。

覆盖：注册 / 登录 / 刷新轮换 / 单端登录踢下线 / 登出 / 鉴权保护。
"""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient

API = "/api/v1"
STRONG_PASSWORD = "password123"


async def test_healthz_and_readiness(client: AsyncClient) -> None:
    health = await client.get("/healthz")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    ready = await client.get("/healthz/ready")
    assert ready.status_code == 200
    body = ready.json()
    assert body["checks"]["database"] is True
    assert body["checks"]["redis"] is None  # 测试未启用 Redis，不阻塞就绪


async def test_register_returns_user_and_tokens(client: AsyncClient) -> None:
    response = await client.post(
        f"{API}/auth/register",
        json={"username": "Alice_01", "password": STRONG_PASSWORD},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["user"]["username"] == "alice_01"
    assert body["user"]["display_name"] == "alice_01"
    assert body["tokens"]["access_token"]
    assert body["tokens"]["refresh_token"]
    assert body["tokens"]["token_type"] == "bearer"
    assert body["tokens"]["expires_in"] > 0


async def test_me_requires_authentication(client: AsyncClient) -> None:
    response = await client.get(f"{API}/me")
    assert response.status_code == 401
    assert response.json()["code"] == "UNAUTHORIZED"


async def test_me_returns_current_user(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    response = await client.get(f"{API}/me", headers=registered_user["headers"])
    assert response.status_code == 200
    assert response.json()["username"] == "alice"


async def test_update_profile(client: AsyncClient, registered_user: dict[str, Any]) -> None:
    response = await client.patch(
        f"{API}/me",
        json={
            "display_name": "爱丽丝",
            "avatar_url": "https://example.com/a.png",
            "bio": "你好",
        },
        headers=registered_user["headers"],
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["display_name"] == "爱丽丝"
    assert body["avatar_url"] == "https://example.com/a.png"
    assert body["bio"] == "你好"

    me = await client.get(f"{API}/me", headers=registered_user["headers"])
    assert me.json()["display_name"] == "爱丽丝"


async def test_update_profile_partial_and_clear(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    partial = await client.patch(
        f"{API}/me", json={"bio": "只改 bio"}, headers=registered_user["headers"]
    )
    assert partial.status_code == 200
    assert partial.json()["bio"] == "只改 bio"

    cleared = await client.patch(
        f"{API}/me", json={"avatar_url": None}, headers=registered_user["headers"]
    )
    assert cleared.status_code == 200
    assert cleared.json()["avatar_url"] is None


async def test_update_profile_rejects_empty_display_name(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    response = await client.patch(
        f"{API}/me", json={"display_name": None}, headers=registered_user["headers"]
    )
    assert response.status_code == 422
    assert response.json()["code"] == "VALIDATION_ERROR"


async def test_duplicate_username_conflict(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    response = await client.post(
        f"{API}/auth/register",
        json={"username": "ALICE", "password": STRONG_PASSWORD},
    )
    assert response.status_code == 409
    assert response.json()["code"] == "CONFLICT"


async def test_weak_password_rejected(client: AsyncClient) -> None:
    response = await client.post(
        f"{API}/auth/register",
        json={"username": "bob", "password": "short"},
    )
    assert response.status_code == 422
    assert response.json()["code"] == "VALIDATION_ERROR"


async def test_login_with_wrong_password(client: AsyncClient, registered_user: Any) -> None:
    response = await client.post(
        f"{API}/auth/login",
        json={"username": "alice", "password": "wrong-password"},
    )
    assert response.status_code == 401
    assert response.json()["code"] == "UNAUTHORIZED"


async def test_login_success(client: AsyncClient, registered_user: Any) -> None:
    response = await client.post(
        f"{API}/auth/login",
        json={"username": "Alice", "password": STRONG_PASSWORD},
    )
    assert response.status_code == 200
    assert response.json()["user"]["username"] == "alice"


async def test_refresh_token_rotation(client: AsyncClient, registered_user: dict[str, Any]) -> None:
    original_refresh = registered_user["tokens"]["refresh_token"]

    refreshed = await client.post(f"{API}/auth/refresh", json={"refresh_token": original_refresh})
    assert refreshed.status_code == 200, refreshed.text
    new_tokens = refreshed.json()
    assert new_tokens["refresh_token"] != original_refresh

    # 旧的 refresh token 已失效（轮换）
    replay = await client.post(f"{API}/auth/refresh", json={"refresh_token": original_refresh})
    assert replay.status_code == 401

    # 新 access token 可用
    me = await client.get(
        f"{API}/me",
        headers={"Authorization": f"Bearer {new_tokens['access_token']}"},
    )
    assert me.status_code == 200


async def test_single_device_login_kicks_previous_session(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    old_headers = registered_user["headers"]

    login = await client.post(
        f"{API}/auth/login",
        json={"username": "alice", "password": STRONG_PASSWORD},
    )
    assert login.status_code == 200
    new_access = login.json()["tokens"]["access_token"]

    # 旧会话被撤销：旧 access token 立即失效（不只是等 JWT 过期）
    old_me = await client.get(f"{API}/me", headers=old_headers)
    assert old_me.status_code == 401
    assert old_me.json()["code"] == "UNAUTHORIZED"

    new_me = await client.get(f"{API}/me", headers={"Authorization": f"Bearer {new_access}"})
    assert new_me.status_code == 200


async def test_logout_revokes_session(client: AsyncClient, registered_user: dict[str, Any]) -> None:
    logout = await client.post(f"{API}/auth/logout", headers=registered_user["headers"])
    assert logout.status_code == 204

    me = await client.get(f"{API}/me", headers=registered_user["headers"])
    assert me.status_code == 401
