"""用量与配额（M3-USAGE）集成测试。

覆盖：
- 初始状态（无记录）的 summary；
- 记录一次调用后：已用 / 剩余 / 按 Bot 汇总 / 明细查询 / 按 Bot 与会话过滤；
- 配额超限：`UsageService.record()` 抛 `QUOTA_EXCEEDED`（HTTP 层不提供写接口，故直接调服务）；
- 用户隔离：只能查到自己的用量；
- 参数校验：负数 / 零 token 被拒绝。
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from httpx import AsyncClient

from app.core.config import Settings
from app.core.db import session_scope
from app.core.errors import AppError
from app.modules.usage import UsageService
from app.modules.users import UserService

API = "/api/v1"
PASSWORD = "password123"


async def _register(client: AsyncClient, username: str) -> dict[str, Any]:
    response = await client.post(
        f"{API}/auth/register", json={"username": username, "password": PASSWORD}
    )
    assert response.status_code == 201, response.text
    payload: dict[str, Any] = response.json()
    payload["headers"] = {"Authorization": f"Bearer {payload['tokens']['access_token']}"}
    return payload


async def _record(
    app: Any,
    user_id: str,
    *,
    prompt_tokens: int = 100,
    completion_tokens: int = 50,
    bot_id: uuid.UUID | None = None,
    conversation_id: uuid.UUID | None = None,
    settings: Settings | None = None,
) -> None:
    """直接调服务落一笔计量（路由层只读，写入口只对 M2 AI runner 开放）。"""
    async with session_scope() as session:
        user = await UserService(session).get_by_id(uuid.UUID(user_id))
        service = UsageService(session, settings or app.state.settings)
        await service.record(
            user=user,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            bot_id=bot_id,
            conversation_id=conversation_id,
            provider="deepseek",
            model="deepseek-chat",
        )


@pytest.mark.integration
async def test_summary_starts_at_zero(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")

    response = await client.get(f"{API}/usage/summary", headers=alice["headers"])
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["used_tokens"] == 0
    assert body["quota_tokens"] == app.state.settings.usage_monthly_token_quota
    assert body["remaining_tokens"] == body["quota_tokens"]
    assert body["by_bot"] == []
    assert body["period_start"] < body["period_end"]

    # 明细为空
    records = await client.get(f"{API}/usage/records", headers=alice["headers"])
    assert records.status_code == 200
    assert records.json() == {"items": [], "total": 0}


@pytest.mark.integration
async def test_record_updates_summary_and_records(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    bot_id = uuid.uuid4()
    conv = await client.post(
        f"{API}/conversations",
        json={"type": "direct", "member_ids": [bob["user"]["id"]]},
        headers=alice["headers"],
    )
    assert conv.status_code == 201, conv.text
    conversation_id = uuid.UUID(conv.json()["id"])

    await _record(app, alice["user"]["id"], prompt_tokens=120, completion_tokens=30)
    await _record(
        app,
        alice["user"]["id"],
        prompt_tokens=200,
        completion_tokens=50,
        bot_id=bot_id,
        conversation_id=conversation_id,
    )

    summary = (await client.get(f"{API}/usage/summary", headers=alice["headers"])).json()
    assert summary["used_tokens"] == 400  # (120+30) + (200+50)
    assert summary["remaining_tokens"] == summary["quota_tokens"] - 400
    assert summary["by_bot"] == [
        {"bot_id": str(bot_id), "tokens": 250},
        {"bot_id": None, "tokens": 150},
    ]

    records = (await client.get(f"{API}/usage/records", headers=alice["headers"])).json()
    assert records["total"] == 2
    first = records["items"][0]
    assert first["bot_id"] == str(bot_id)
    assert first["prompt_tokens"] == 200
    assert first["completion_tokens"] == 50
    assert first["total_tokens"] == 250
    assert first["provider"] == "deepseek"

    filtered = await client.get(f"{API}/usage/records?bot_id={bot_id}", headers=alice["headers"])
    assert filtered.json()["total"] == 1

    by_conversation = await client.get(
        f"{API}/usage/records?conversation_id={conversation_id}", headers=alice["headers"]
    )
    assert by_conversation.json()["total"] == 1


@pytest.mark.integration
async def test_usage_is_isolated_per_user(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    await _record(app, alice["user"]["id"], prompt_tokens=100)

    bob_summary = (await client.get(f"{API}/usage/summary", headers=bob["headers"])).json()
    assert bob_summary["used_tokens"] == 0
    assert bob_summary["by_bot"] == []
    bob_records = (await client.get(f"{API}/usage/records", headers=bob["headers"])).json()
    assert bob_records["total"] == 0


@pytest.mark.integration
async def test_quota_exceeded_rejects_write(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    tight = Settings(_env_file=None, usage_monthly_token_quota=100)

    await _record(app, alice["user"]["id"], prompt_tokens=60, completion_tokens=30, settings=tight)

    with pytest.raises(AppError) as excinfo:
        await _record(
            app, alice["user"]["id"], prompt_tokens=50, completion_tokens=0, settings=tight
        )
    assert excinfo.value.code == "QUOTA_EXCEEDED"
    assert excinfo.value.status_code == 413
    assert excinfo.value.detail == {
        "quota_tokens": 100,
        "used_tokens": 90,
        "requested_tokens": 50,
    }

    # 未超限的调用仍然可以写入
    await _record(app, alice["user"]["id"], prompt_tokens=5, completion_tokens=5, settings=tight)
    # summary 用的是应用级配额（app.state.settings），这里只断言"已用"累加正确
    summary = (await client.get(f"{API}/usage/summary", headers=alice["headers"])).json()
    assert summary["used_tokens"] == 100
    assert summary["remaining_tokens"] == summary["quota_tokens"] - 100


@pytest.mark.integration
async def test_record_rejects_invalid_tokens(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")

    with pytest.raises(AppError) as negative:
        await _record(app, alice["user"]["id"], prompt_tokens=-1)
    assert negative.value.code == "VALIDATION_ERROR"

    with pytest.raises(AppError) as zero:
        await _record(app, alice["user"]["id"], prompt_tokens=0, completion_tokens=0)
    assert zero.value.code == "VALIDATION_ERROR"
