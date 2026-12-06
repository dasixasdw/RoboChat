"""消息域领域事件载荷。

事件类型（供 realtime / sync / bots 订阅）：
- `message.created`：新消息入库并已分配 seq
- `message.read`：某成员的已读游标前进
- `message.recalled`：消息被撤回

约定：payload **只含元数据与加密后的 content**，不含明文（服务端本来也没有明文）。
"""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, Field

from app.modules.messages.schemas import Mention

EVENT_MESSAGE_CREATED = "message.created"
EVENT_MESSAGE_READ = "message.read"
EVENT_MESSAGE_RECALLED = "message.recalled"


class MessageCreatedPayload(BaseModel):
    message_id: uuid.UUID
    conversation_id: uuid.UUID
    seq: int
    sender_type: str
    sender_id: uuid.UUID
    #: 发送者展示信息：realtime 直接用于 WS `message.created.sender`，避免再查库
    sender_display_name: str = ""
    sender_avatar_url: str | None = None
    kind: str
    content: dict[str, object] = Field(description="加密信封，原样透传")
    client_msg_id: str | None = None
    reply_to_message_id: uuid.UUID | None = None
    created_at: datetime
    status: str = "active"
    ai: dict[str, object] | None = None
    #: 需要投递的成员（不含发送者），由 realtime 决定在线推送 / 离线留存
    recipient_ids: list[uuid.UUID] = Field(default_factory=list)
    #: 各成员在本条消息入库后的未读数（用户 ID → 未读条数）：通知事件直接用它，
    #: 避免 realtime 在已提交事务的事件回调里再开一次查询。
    recipient_unread: dict[str, int] = Field(default_factory=dict)
    #: 处于免打扰状态的成员（这些成员仍然收到消息，但不弹系统通知）
    recipient_muted: list[uuid.UUID] = Field(default_factory=list)
    #: @ 提及的主体（明文元数据，供 Bot 触发判定）
    mentions: list[Mention] = Field(default_factory=list)


class MessageReadPayload(BaseModel):
    conversation_id: uuid.UUID
    user_id: uuid.UUID
    last_read_seq: int
    #: 需要接收已读回执的成员（不含读者本人）
    recipient_ids: list[uuid.UUID] = Field(default_factory=list)


class MessageRecalledPayload(BaseModel):
    message_id: uuid.UUID
    conversation_id: uuid.UUID
    seq: int
    sender_id: uuid.UUID
    #: 需要收到撤回通知的成员（不含操作者本人），由 realtime 直接推送 WS 事件。
    #: 撤回不产生新 seq，如果只靠 `/sync/after` 增量，其他成员永远看不到撤回；
    #: 所以这里必须主动广播（客户端收到后立即把气泡改成「已撤回」并清空正文）。
    recipient_ids: list[uuid.UUID] = Field(default_factory=list)
