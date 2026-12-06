"""待办事项 ORM 模型（Bot 工具创建/查询/完成）。

待办与会话关联，内容为 Bot 从群聊中提取的**明文结构化数据**（非 E2EE 密文）；
会话隔离与成员权限由 `TodoService` 通过 `ConversationService.require_bot_member` 保证。
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, Index, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, UTCDateTime


class Todo(Base):
    __tablename__ = "todos"
    __table_args__ = (
        Index(
            "ix_todos_conversation_id_status_created_at",
            "conversation_id",
            "status",
            "created_at",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    conversation_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey(
            "conversations.id",
            ondelete="CASCADE",
            name="fk_todos_conversation_id_conversations",
        ),
        nullable=False,
    )
    #: 待办内容（与 `TodoItem.content` 的 512 上限保持一致）
    content: Mapped[str] = mapped_column(String(512), nullable=False)
    assignee: Mapped[str | None] = mapped_column(String(64), nullable=True)
    due: Mapped[str | None] = mapped_column(String(64), nullable=True)
    priority: Mapped[str | None] = mapped_column(String(16), nullable=True)
    #: pending | completed
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="pending", server_default="pending"
    )
    #: 创建主体（Bot 工具创建时为 "bot" + bot_id）
    created_by_type: Mapped[str | None] = mapped_column(String(16), nullable=True)
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


__all__ = ["Todo"]
