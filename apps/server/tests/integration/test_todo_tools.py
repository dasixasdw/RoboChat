"""待办事项持久化与权限隔离集成测试。"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from httpx import AsyncClient

from app.core.db import get_sessionmaker
from app.core.errors import ForbiddenError, NotFoundError
from app.modules.conversations import ConversationRepository
from app.modules.todos import TodoService

API = "/api/v1"


async def _register(client: AsyncClient, username: str) -> dict[str, Any]:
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


async def _add_bot_member(conversation_id: uuid.UUID, bot_id: uuid.UUID) -> None:
    async with get_sessionmaker()() as session:
        await ConversationRepository(session).add_member(
            conversation_id=conversation_id,
            principal_type="bot",
            principal_id=bot_id,
            role="bot",
        )
        await session.commit()


@pytest.mark.integration
async def test_todo_service_create_list_complete(client: AsyncClient) -> None:
    alice = await _register(client, "alicetodo")
    bob = await _register(client, "bobtodo")
    conversation_id = uuid.UUID(await _direct(client, alice, bob))
    bot_id = uuid.uuid4()
    await _add_bot_member(conversation_id, bot_id)

    async with get_sessionmaker()() as session:
        created = await TodoService(session).create(
            conversation_id=conversation_id,
            bot_id=bot_id,
            content="写周报",
            assignee="张三",
            priority="high",
        )
    assert created.status == "pending"
    assert created.content == "写周报"
    assert created.assignee == "张三"
    assert created.priority == "high"

    async with get_sessionmaker()() as session:
        pending = await TodoService(session).list_pending(
            conversation_id=conversation_id, bot_id=bot_id
        )
    assert len(pending) == 1
    assert pending[0].id == created.id

    async with get_sessionmaker()() as session:
        done = await TodoService(session).complete(
            conversation_id=conversation_id, bot_id=bot_id, todo_id=created.id
        )
    assert done.status == "completed"
    assert done.completed_at is not None

    async with get_sessionmaker()() as session:
        pending = await TodoService(session).list_pending(
            conversation_id=conversation_id, bot_id=bot_id
        )
    assert pending == []


@pytest.mark.integration
async def test_todo_permission_and_isolation(client: AsyncClient) -> None:
    alice = await _register(client, "aliceiso")
    bob = await _register(client, "bobiso")
    carol = await _register(client, "caroliso")
    conv_a = uuid.UUID(await _direct(client, alice, bob))
    conv_b = uuid.UUID(await _direct(client, alice, carol))
    bot_a = uuid.uuid4()
    outsider = uuid.uuid4()

    await _add_bot_member(conv_a, bot_a)
    await _add_bot_member(conv_b, bot_a)

    async with get_sessionmaker()() as session:
        created = await TodoService(session).create(
            conversation_id=conv_a, bot_id=bot_a, content="A 的待办"
        )

    # 会话隔离：conv_b 看不到 conv_a 的待办
    async with get_sessionmaker()() as session:
        assert await TodoService(session).list_pending(conversation_id=conv_b, bot_id=bot_a) == []

    # complete 只能操作本会话：conv_a 的待办不能在 conv_b 完成
    async with get_sessionmaker()() as session:
        with pytest.raises(NotFoundError):
            await TodoService(session).complete(
                conversation_id=conv_b, bot_id=bot_a, todo_id=created.id
            )

    # 非成员 Bot 越权
    async with get_sessionmaker()() as session:
        with pytest.raises(ForbiddenError):
            await TodoService(session).create(
                conversation_id=conv_a, bot_id=outsider, content="越权"
            )
