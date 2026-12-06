"""待办事项数据访问层（只做 SQL / 状态读写，不含权限判断）。"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.todos.models import Todo


class TodoRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(
        self,
        *,
        conversation_id: uuid.UUID,
        content: str,
        assignee: str | None,
        due: str | None,
        priority: str | None,
        actor_type: str | None,
        actor_id: uuid.UUID | None,
    ) -> Todo:
        todo = Todo(
            conversation_id=conversation_id,
            content=content,
            assignee=assignee,
            due=due,
            priority=priority,
            status="pending",
            created_by_type=actor_type,
            created_by_id=actor_id,
        )
        self._session.add(todo)
        await self._session.flush()
        return todo

    async def list_pending(self, conversation_id: uuid.UUID, *, limit: int) -> list[Todo]:
        statement = (
            select(Todo)
            .where(Todo.conversation_id == conversation_id, Todo.status == "pending")
            .order_by(Todo.created_at.desc())
            .limit(limit)
        )
        return list((await self._session.execute(statement)).scalars())

    async def get(self, conversation_id: uuid.UUID, todo_id: uuid.UUID) -> Todo | None:
        statement = select(Todo).where(Todo.id == todo_id, Todo.conversation_id == conversation_id)
        return (await self._session.execute(statement)).scalar_one_or_none()


__all__ = ["TodoRepository"]
