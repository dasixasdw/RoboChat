"""在线状态对外结构（参与 OpenAPI 契约导出）。"""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class PresenceOut(BaseModel):
    """单个用户的在线状态。"""

    model_config = ConfigDict(from_attributes=True)

    user_id: uuid.UUID
    online: bool
    last_seen_at: datetime | None = Field(
        default=None, description="最近一次在线时间（离线时可展示「最后在线」）"
    )


class PresenceListOut(BaseModel):
    """一组用户的在线状态（会话成员列表用）。"""

    items: list[PresenceOut]


class PeerPresenceOut(BaseModel):
    """与当前用户建立过通讯的联系人在线状态（仅含公开字段与在线状态）。"""

    user_id: uuid.UUID
    username: str
    display_name: str
    avatar_url: str | None = None
    online: bool
    last_seen_at: datetime | None = Field(
        default=None, description="最近一次在线时间（离线时可展示「最后在线」）"
    )
    direct_conversation_id: uuid.UUID | None = Field(
        default=None, description="若双方已建立单聊，返回该单聊会话 ID 以便一键跳转"
    )


class PeerPresenceListOut(BaseModel):
    """当前用户建立过通讯的联系人在线状态列表。"""

    items: list[PeerPresenceOut]
    online_count: int
    total_count: int


__all__ = ["PeerPresenceListOut", "PeerPresenceOut", "PresenceListOut", "PresenceOut"]
