"""用户搜索 / 公开资料接口测试（M1-UI 前置：新建会话、成员展示）。"""

from __future__ import annotations

from typing import Any

import pytest
from httpx import AsyncClient

API = "/api/v1"


async def _register(
    client: AsyncClient, username: str, display_name: str | None = None
) -> dict[str, Any]:
    body: dict[str, Any] = {"username": username, "password": "password123"}
    if display_name is not None:
        body["display_name"] = display_name
    response = await client.post(f"{API}/auth/register", json=body)
    assert response.status_code == 201, response.text
    payload: dict[str, Any] = response.json()
    payload["headers"] = {"Authorization": f"Bearer {payload['tokens']['access_token']}"}
    return payload


@pytest.mark.integration
async def test_search_users_by_username(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    await _register(client, "bob_search")
    carol = await _register(client, "carol_search")

    response = await client.get(
        f"{API}/users/search", params={"q": "search"}, headers=alice["headers"]
    )
    assert response.status_code == 200, response.text
    usernames = {item["username"] for item in response.json()}
    assert usernames == {"bob_search", "carol_search"}, "应命中两个用户且排除自己"
    first = response.json()[0]
    assert "public_key" not in first and "password" not in first

    limited = await client.get(
        f"{API}/users/search", params={"q": "search", "limit": 1}, headers=carol["headers"]
    )
    assert limited.status_code == 200
    assert len(limited.json()) == 1

    anonymous = await client.get(f"{API}/users/search", params={"q": "search"})
    assert anonymous.status_code == 401

    # 空关键字不合法
    empty = await client.get(f"{API}/users/search", params={"q": ""}, headers=alice["headers"])
    assert empty.status_code == 422


@pytest.mark.integration
async def test_search_users_by_display_name_and_escape_wildcards(client: AsyncClient) -> None:
    alice = await _register(client, "alice_dn", display_name="艾丽丝")
    await _register(client, "bob_plain", display_name="前端工程师小明")
    await _register(client, "carol_score", display_name="100%靠谱")
    await _register(client, "dave_under", display_name="hello_world")
    await _register(client, "eveplain", display_name="helloXworld")

    # 按中文昵称模糊搜索
    by_nick = await client.get(
        f"{API}/users/search", params={"q": "小明"}, headers=alice["headers"]
    )
    assert by_nick.status_code == 200, by_nick.text
    assert [item["username"] for item in by_nick.json()] == ["bob_plain"]

    # % 必须被按字面量转义，不能作为通配符匹配所有用户
    by_percent = await client.get(
        f"{API}/users/search", params={"q": "%"}, headers=alice["headers"]
    )
    assert by_percent.status_code == 200, by_percent.text
    assert [item["username"] for item in by_percent.json()] == ["carol_score"]

    # _ 必须被按字面量转义，不会把 "helloXworld" 或无关用户名误匹配出来
    by_underscore = await client.get(
        f"{API}/users/search", params={"q": "hello_world"}, headers=alice["headers"]
    )
    assert by_underscore.status_code == 200, by_underscore.text
    assert [item["username"] for item in by_underscore.json()] == ["dave_under"]

    # 单个 _ 只能命中真正含下划线的用户名或昵称，且排除自己（alice_dn）
    single_under = await client.get(
        f"{API}/users/search", params={"q": "_"}, headers=alice["headers"]
    )
    assert single_under.status_code == 200, single_under.text
    assert {item["username"] for item in single_under.json()} == {
        "bob_plain",
        "carol_score",
        "dave_under",
    }

    # 纯空白搜索返回空结果，不泄露全量用户
    spaces = await client.get(f"{API}/users/search", params={"q": "   "}, headers=alice["headers"])
    assert spaces.status_code == 200, spaces.text
    assert spaces.json() == []


@pytest.mark.integration
async def test_get_user_public_profile_and_batch(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob_profile")

    single = await client.get(f"{API}/users/{bob['user']['id']}", headers=alice["headers"])
    assert single.status_code == 200, single.text
    assert single.json()["username"] == "bob_profile"
    assert single.json()["display_name"] == "bob_profile"

    missing = await client.get(
        f"{API}/users/00000000-0000-0000-0000-000000000000", headers=alice["headers"]
    )
    assert missing.status_code == 404

    batch = await client.post(
        f"{API}/users/batch",
        json={"user_ids": [bob["user"]["id"], alice["user"]["id"]]},
        headers=alice["headers"],
    )
    assert batch.status_code == 200, batch.text
    assert {item["username"] for item in batch.json()} == {"bob_profile", "alice"}

    # 未知 ID 被忽略，不报错（UI 批量展示容错）
    partial = await client.post(
        f"{API}/users/batch",
        json={
            "user_ids": [bob["user"]["id"], "00000000-0000-0000-0000-000000000000"],
        },
        headers=alice["headers"],
    )
    assert partial.status_code == 200
    assert [item["username"] for item in partial.json()] == ["bob_profile"]

    anonymous = await client.get(f"{API}/users/{bob['user']['id']}")
    assert anonymous.status_code == 401
