"""待办事项业务逻辑：创建 / 查询未完成 / 完成。

所有操作都先通过 `ConversationService.require_bot_member` 校验 Bot 是该会话的
活跃成员，再按固定的 conversation_id 读写，因此不存在跨会话越权。
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError
from app.modules.conversations import ConversationService
from app.modules.todos.models import Todo
from app.modules.todos.repository import TodoRepository
from app.modules.todos.schemas import TodoOut


class TodoService:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session
        self._repo = TodoRepository(session)
        self._conversations = ConversationService(session)

    async def create(
        self,
        *,
        conversation_id: uuid.UUID,
        bot_id: uuid.UUID,
        content: str,
        assignee: str | None = None,
        due: str | None = None,
        priority: str | None = None,
    ) -> TodoOut:
        await self._conversations.require_bot_member(conversation_id, bot_id)
        todo = await self._repo.create(
            conversation_id=conversation_id,
            content=content,
            assignee=assignee,
            due=due,
            priority=priority,
            actor_type="bot",
            actor_id=bot_id,
        )
        await self._session.commit()
        await self._session.refresh(todo)
        return TodoOut.model_validate(todo)

    async def list_pending(
        self, *, conversation_id: uuid.UUID, bot_id: uuid.UUID, limit: int = 20
    ) -> list[TodoOut]:
        await self._conversations.require_bot_member(conversation_id, bot_id)
        todos = await self._repo.list_pending(conversation_id, limit=limit)
        return [TodoOut.model_validate(todo) for todo in todos]

    async def complete(
        self, *, conversation_id: uuid.UUID, bot_id: uuid.UUID, todo_id: uuid.UUID
    ) -> TodoOut:
        await self._conversations.require_bot_member(conversation_id, bot_id)
        todo: Todo | None = await self._repo.get(conversation_id, todo_id)
        if todo is None:
            raise NotFoundError("待办不存在或不属于当前会话")
        if todo.status == "completed":
            return TodoOut.model_validate(todo)
        todo.status = "completed"
        todo.completed_at = datetime.now(UTC)
        await self._session.commit()
        await self._session.refresh(todo)
        return TodoOut.model_validate(todo)


__all__ = ["TodoService"]
