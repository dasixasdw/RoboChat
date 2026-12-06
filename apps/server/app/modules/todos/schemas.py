"""待办事项对外数据结构（供 AI 工具返回 JSON）。"""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class TodoOut(BaseModel):
    """单条待办（JSON 序列化友好；id 为 UUID，时间戳为 ISO）。"""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    conversation_id: uuid.UUID
    content: str
    assignee: str | None = None
    due: str | None = None
    priority: str | None = None
    status: str
    completed_at: datetime | None = None
    created_at: datetime


__all__ = ["TodoOut"]
