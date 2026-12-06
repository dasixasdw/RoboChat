"""WebSocket 事件契约 v1（服务端为唯一事实源）。

约定：
- 事件信封：`{v, id, type, ts, reply_to?, data}`；
- 每个 `type` 对应一个强类型 data 结构，由 Pydantic 生成 JSON Schema；
- 该文件同时用于：运行时解析/校验、契约导出（contracts/ws-events.v1.json）、前端类型生成；
- 只做加法演进：新增事件/可选字段；破坏性调整升 v2（见 docs/protocol.md）。
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, RootModel

from app.modules.messages import CipherEnvelope, Mention
from app.modules.users import UserOut

# ---------------------------------------------------------------------------
# 信封
# ---------------------------------------------------------------------------


class WSEnvelope(BaseModel):
    """所有 WS 事件共用信封（字段语义见 docs/protocol.md §3）。"""

    model_config = ConfigDict(extra="forbid")

    v: int = Field(default=1, description="协议版本（当前 1）")
    id: str = Field(min_length=1, max_length=64, description="事件 ID（ULID/UUID）")
    ts: int = Field(description="发送方毫秒时间戳（仅观测，排序用 seq）")
    type: str = Field(description="事件类型")
    reply_to: str | None = Field(default=None, description="服务端下行时回指客户端事件 id")


# ---------------------------------------------------------------------------
# 公共数据结构
# ---------------------------------------------------------------------------


class WSErrorData(BaseModel):
    """错误负载（与 REST 错误体保持一致语义）。"""

    code: str
    message: str
    retryable: bool = False
    retry_after_ms: int | None = None
    detail: dict[str, Any] | None = None


class WSLimits(BaseModel):
    max_message_bytes: int
    ws_outbox: int


class SenderBrief(BaseModel):
    type: Literal["user", "bot", "system"]
    id: uuid.UUID
    display_name: str
    avatar_url: str | None = None


class AIMeta(BaseModel):
    run_id: uuid.UUID | None = None
    provider: str | None = None
    model: str | None = None
    tokens_in: int | None = None
    tokens_out: int | None = None


class MessageObject(BaseModel):
    """正式消息（已持久化、有会话内 seq）。

    `content` 是客户端加密信封（E2EE），服务端只做结构校验、原样透传，
    与 REST `MessageOut.content` 保持同一语义（见 docs/data-model.md §8）。
    """

    id: uuid.UUID
    conversation_id: uuid.UUID
    seq: int = Field(ge=1)
    sender: SenderBrief
    kind: Literal["text"] = "text"
    content: CipherEnvelope
    status: Literal["active", "edited", "recalled", "interrupted", "deleted"] = "active"
    client_msg_id: str | None = None
    reply_to_message_id: uuid.UUID | None = None
    created_at: datetime
    edited_at: datetime | None = None
    ai: AIMeta | None = None


# ---------------------------------------------------------------------------
# 客户端 → 服务端事件
# ---------------------------------------------------------------------------


class AuthData(BaseModel):
    token: str


class PingData(BaseModel):
    nonce: str | None = None


class MessageSendData(BaseModel):
    client_msg_id: str = Field(min_length=8, max_length=64)
    conversation_id: uuid.UUID
    kind: Literal["text"] = "text"
    content: CipherEnvelope = Field(description="端到端加密信封：WS 与 REST 使用同一结构")
    reply_to_message_id: uuid.UUID | None = None
    mentions: list[Mention] = Field(default_factory=list)


class MessageReadData(BaseModel):
    conversation_id: uuid.UUID
    last_read_seq: int = Field(ge=0)


class TypingStartData(BaseModel):
    conversation_id: uuid.UUID


class TypingStopData(BaseModel):
    conversation_id: uuid.UUID


class AICancelData(BaseModel):
    run_id: uuid.UUID


class AIRetryData(BaseModel):
    run_id: uuid.UUID


class AuthClientEvent(WSEnvelope):
    type: Literal["auth"] = "auth"
    data: AuthData


class PingClientEvent(WSEnvelope):
    type: Literal["ping"] = "ping"
    data: PingData = Field(default_factory=PingData)


class MessageSendClientEvent(WSEnvelope):
    type: Literal["message.send"] = "message.send"
    data: MessageSendData


class MessageReadClientEvent(WSEnvelope):
    type: Literal["message.read"] = "message.read"
    data: MessageReadData


class TypingStartClientEvent(WSEnvelope):
    type: Literal["typing.start"] = "typing.start"
    data: TypingStartData


class TypingStopClientEvent(WSEnvelope):
    type: Literal["typing.stop"] = "typing.stop"
    data: TypingStopData


class AICancelClientEvent(WSEnvelope):
    type: Literal["ai.cancel"] = "ai.cancel"
    data: AICancelData


class AIRetryClientEvent(WSEnvelope):
    type: Literal["ai.retry"] = "ai.retry"
    data: AIRetryData


# ---------------------------------------------------------------------------
# 服务端 → 客户端事件
# ---------------------------------------------------------------------------


class AuthOkData(BaseModel):
    user: UserOut
    server_time: datetime
    limits: WSLimits


class PongData(BaseModel):
    nonce: str | None = None


class MessageAckData(BaseModel):
    client_msg_id: str
    message_id: uuid.UUID
    seq: int = Field(ge=1)
    created_at: datetime
    duplicate: bool = False


class MessageCreatedData(BaseModel):
    message: MessageObject


class MessageUpdatedData(BaseModel):
    message: MessageObject


class MessageDeltaData(BaseModel):
    run_id: uuid.UUID
    conversation_id: uuid.UUID
    draft_id: str
    bot_id: uuid.UUID
    index: int = Field(ge=0)
    chunk: str


class MessageCompletedData(BaseModel):
    run_id: uuid.UUID
    draft_id: str
    message: MessageObject


class MessageFailedData(BaseModel):
    run_id: uuid.UUID
    draft_id: str | None = None
    conversation_id: uuid.UUID
    error: WSErrorData
    partial: str | None = None
    attempt: int = 0


class AIFinalizeRequiredData(BaseModel):
    """服务端已完成生成，等待客户端加密后一次性定稿。"""

    run_id: uuid.UUID
    conversation_id: uuid.UUID
    draft_id: str
    provider: str
    model: str
    content: str
    interrupted: bool = False
    actor_type: str = "user"
    bot_id: uuid.UUID | None = None
    bot_name: str | None = None


class ReceiptReadData(BaseModel):
    conversation_id: uuid.UUID
    user_id: uuid.UUID
    last_read_seq: int


class TypingServerData(BaseModel):
    conversation_id: uuid.UUID
    user_id: uuid.UUID
    state: Literal["start", "stop"]


class PresenceUpdateData(BaseModel):
    user_id: uuid.UUID
    online: bool
    last_seen_at: datetime | None = None


class SyncRequiredData(BaseModel):
    reason: Literal["reconnect", "gap", "server_restart"]


class NotificationUnreadData(BaseModel):
    """某会话的未读数变化（M3-NOTIFY-1）。

    服务端在消息入库、按接收者算好未读数后下发；客户端据此更新角标/系统通知，
    不需要额外请求。`unread` 是该会话的**当前**未读数（不是增量）。
    """

    conversation_id: uuid.UUID
    unread: int = Field(ge=0, description="该会话当前未读数")


class ConversationMemberChangedData(BaseModel):
    """成员变更（入群 / 退群 / 被移出）。"""

    conversation_id: uuid.UUID
    member_ids: list[uuid.UUID] = Field(default_factory=list)
    actor_id: uuid.UUID
    role: str = "member"


class ConversationMemberRoleChangedData(BaseModel):
    """成员角色变更（admin ↔ member）。"""

    conversation_id: uuid.UUID
    member_id: uuid.UUID
    actor_id: uuid.UUID
    role: str


class ConversationUpdatedData(BaseModel):
    """群资料变更（群名 / 头像 / 公告）。"""

    conversation_id: uuid.UUID
    actor_id: uuid.UUID
    title: str | None = None
    avatar_url: str | None = None
    announcement: str | None = None


class AuthOkServerEvent(WSEnvelope):
    type: Literal["auth.ok"] = "auth.ok"
    data: AuthOkData


class PongServerEvent(WSEnvelope):
    type: Literal["pong"] = "pong"
    data: PongData = Field(default_factory=PongData)


class MessageAckServerEvent(WSEnvelope):
    type: Literal["message.ack"] = "message.ack"
    data: MessageAckData


class MessageCreatedServerEvent(WSEnvelope):
    type: Literal["message.created"] = "message.created"
    data: MessageCreatedData


class MessageUpdatedServerEvent(WSEnvelope):
    type: Literal["message.updated"] = "message.updated"
    data: MessageUpdatedData


class MessageRecalledData(BaseModel):
    """撤回通知（M1-MSG：撤回即时可见）。

    只带定位信息与最终状态，**不带正文**：撤回后正文已清空，客户端只需把本地
    对应消息改成 `status=recalled` 并停止展示内容即可，避免为了状态变更重传密文。
    """

    message_id: uuid.UUID
    conversation_id: uuid.UUID
    seq: int = Field(ge=1)
    status: Literal["recalled"] = "recalled"


class MessageRecalledServerEvent(WSEnvelope):
    type: Literal["message.recalled"] = "message.recalled"
    data: MessageRecalledData


class MessageDeltaServerEvent(WSEnvelope):
    type: Literal["message.delta"] = "message.delta"
    data: MessageDeltaData


class MessageCompletedServerEvent(WSEnvelope):
    type: Literal["message.completed"] = "message.completed"
    data: MessageCompletedData


class MessageFailedServerEvent(WSEnvelope):
    type: Literal["message.failed"] = "message.failed"
    data: MessageFailedData


class AIFinalizeRequiredServerEvent(WSEnvelope):
    type: Literal["ai.finalize_required"] = "ai.finalize_required"
    data: AIFinalizeRequiredData


class ReceiptReadServerEvent(WSEnvelope):
    type: Literal["receipt.read"] = "receipt.read"
    data: ReceiptReadData


class TypingServerEvent(WSEnvelope):
    type: Literal["typing"] = "typing"
    data: TypingServerData


class PresenceUpdateServerEvent(WSEnvelope):
    type: Literal["presence.update"] = "presence.update"
    data: PresenceUpdateData


class SyncRequiredServerEvent(WSEnvelope):
    type: Literal["sync.required"] = "sync.required"
    data: SyncRequiredData


class ConversationMemberJoinedServerEvent(WSEnvelope):
    type: Literal["conversation.member.joined"] = "conversation.member.joined"
    data: ConversationMemberChangedData


class ConversationMemberLeftServerEvent(WSEnvelope):
    type: Literal["conversation.member.left"] = "conversation.member.left"
    data: ConversationMemberChangedData


class ConversationMemberRemovedServerEvent(WSEnvelope):
    type: Literal["conversation.member.removed"] = "conversation.member.removed"
    data: ConversationMemberChangedData


class ConversationMemberRoleChangedServerEvent(WSEnvelope):
    type: Literal["conversation.member.role_changed"] = "conversation.member.role_changed"
    data: ConversationMemberRoleChangedData


class ConversationUpdatedServerEvent(WSEnvelope):
    type: Literal["conversation.updated"] = "conversation.updated"
    data: ConversationUpdatedData


class NotificationUnreadServerEvent(WSEnvelope):
    type: Literal["notification.unread"] = "notification.unread"
    data: NotificationUnreadData


class ErrorServerEvent(WSEnvelope):
    type: Literal["error"] = "error"
    data: WSErrorData


# ---------------------------------------------------------------------------
# 类型别名与契约导出
# ---------------------------------------------------------------------------

# fmt: off
ClientEventV1 = Annotated[
    AuthClientEvent
    | PingClientEvent
    | MessageSendClientEvent
    | MessageReadClientEvent
    | TypingStartClientEvent
    | TypingStopClientEvent
    | AICancelClientEvent
    | AIRetryClientEvent,
    Field(discriminator="type"),
]

ServerEventV1 = Annotated[
    AuthOkServerEvent
    | PongServerEvent
    | MessageAckServerEvent
    | MessageCreatedServerEvent
    | MessageUpdatedServerEvent
    | MessageRecalledServerEvent
    | MessageDeltaServerEvent
    | MessageCompletedServerEvent
    | MessageFailedServerEvent
    | AIFinalizeRequiredServerEvent
    | ReceiptReadServerEvent
    | TypingServerEvent
    | PresenceUpdateServerEvent
    | SyncRequiredServerEvent
    | ConversationMemberJoinedServerEvent
    | ConversationMemberLeftServerEvent
    | ConversationMemberRemovedServerEvent
    | ConversationMemberRoleChangedServerEvent
    | ConversationUpdatedServerEvent
    | NotificationUnreadServerEvent
    | ErrorServerEvent,
    Field(discriminator="type"),
]

AnyEventV1 = Annotated[
    AuthClientEvent
    | PingClientEvent
    | MessageSendClientEvent
    | MessageReadClientEvent
    | TypingStartClientEvent
    | TypingStopClientEvent
    | AICancelClientEvent
    | AIRetryClientEvent
    | AuthOkServerEvent
    | PongServerEvent
    | MessageAckServerEvent
    | MessageCreatedServerEvent
    | MessageUpdatedServerEvent
    | MessageRecalledServerEvent
    | MessageDeltaServerEvent
    | MessageCompletedServerEvent
    | MessageFailedServerEvent
    | AIFinalizeRequiredServerEvent
    | ReceiptReadServerEvent
    | TypingServerEvent
    | PresenceUpdateServerEvent
    | SyncRequiredServerEvent
    | ConversationMemberJoinedServerEvent
    | ConversationMemberLeftServerEvent
    | ConversationMemberRemovedServerEvent
    | ConversationMemberRoleChangedServerEvent
    | ConversationUpdatedServerEvent
    | NotificationUnreadServerEvent
    | ErrorServerEvent,
    Field(discriminator="type"),
]
# fmt: on


class WSContractV1(RootModel[AnyEventV1]):
    """v1 全量事件联合：契约导出与前端运行时校验的根模型。"""


CLIENT_EVENT_MODELS: tuple[type[BaseModel], ...] = (
    AuthClientEvent,
    PingClientEvent,
    MessageSendClientEvent,
    MessageReadClientEvent,
    TypingStartClientEvent,
    TypingStopClientEvent,
    AICancelClientEvent,
    AIRetryClientEvent,
)

SERVER_EVENT_MODELS: tuple[type[BaseModel], ...] = (
    ConversationMemberJoinedServerEvent,
    ConversationMemberLeftServerEvent,
    ConversationMemberRemovedServerEvent,
    ConversationMemberRoleChangedServerEvent,
    ConversationUpdatedServerEvent,
    NotificationUnreadServerEvent,
    AuthOkServerEvent,
    PongServerEvent,
    MessageAckServerEvent,
    MessageCreatedServerEvent,
    MessageUpdatedServerEvent,
    MessageRecalledServerEvent,
    MessageDeltaServerEvent,
    MessageCompletedServerEvent,
    MessageFailedServerEvent,
    AIFinalizeRequiredServerEvent,
    ReceiptReadServerEvent,
    TypingServerEvent,
    PresenceUpdateServerEvent,
    SyncRequiredServerEvent,
    ErrorServerEvent,
)


def build_ws_contract() -> dict[str, Any]:
    """生成 JSON Schema（用于 contracts/ws-events.v1.json 与前端代码生成）。"""
    schema = WSContractV1.model_json_schema(ref_template="#/$defs/{model}")
    schema["$id"] = "https://robochat.local/contracts/ws-events.v1.json"
    schema["title"] = "WSEventV1"
    schema["x-contract-version"] = 1
    return schema


__all__ = [
    "CLIENT_EVENT_MODELS",
    "SERVER_EVENT_MODELS",
    "AICancelClientEvent",
    "AICancelData",
    "AIFinalizeRequiredData",
    "AIFinalizeRequiredServerEvent",
    "AIRetryClientEvent",
    "AIRetryData",
    "AnyEventV1",
    "AuthClientEvent",
    "AuthData",
    "AuthOkData",
    "AuthOkServerEvent",
    "ClientEventV1",
    "ConversationMemberChangedData",
    "ConversationMemberJoinedServerEvent",
    "ConversationMemberLeftServerEvent",
    "ConversationMemberRemovedServerEvent",
    "ConversationMemberRoleChangedData",
    "ConversationMemberRoleChangedServerEvent",
    "ConversationUpdatedData",
    "ConversationUpdatedServerEvent",
    "ErrorServerEvent",
    "MessageAckData",
    "MessageAckServerEvent",
    "MessageCompletedData",
    "MessageCompletedServerEvent",
    "MessageCreatedData",
    "MessageCreatedServerEvent",
    "MessageDeltaData",
    "MessageDeltaServerEvent",
    "MessageFailedData",
    "MessageFailedServerEvent",
    "MessageObject",
    "MessageReadClientEvent",
    "MessageReadData",
    "MessageRecalledData",
    "MessageRecalledServerEvent",
    "MessageSendClientEvent",
    "MessageSendData",
    "MessageUpdatedData",
    "MessageUpdatedServerEvent",
    "NotificationUnreadData",
    "NotificationUnreadServerEvent",
    "PingClientEvent",
    "PingData",
    "PongData",
    "PongServerEvent",
    "PresenceUpdateData",
    "PresenceUpdateServerEvent",
    "ReceiptReadData",
    "ReceiptReadServerEvent",
    "SenderBrief",
    "ServerEventV1",
    "SyncRequiredData",
    "SyncRequiredServerEvent",
    "TypingServerData",
    "TypingServerEvent",
    "TypingStartClientEvent",
    "TypingStartData",
    "TypingStopClientEvent",
    "TypingStopData",
    "WSEnvelope",
    "WSErrorData",
    "WSLimits",
    "build_ws_contract",
]
