"""WS 协议工具：信封构造、客户端事件解析、错误事件。

网关与测试都通过这里构造/解析，避免各处手拼 JSON。
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, TypeAdapter, ValidationError

from app.core.config import Settings
from app.core.errors import ErrorCode, error_payload
from app.modules.messages import CipherEnvelope
from app.modules.realtime.schemas import (
    AIFinalizeRequiredData,
    AIFinalizeRequiredServerEvent,
    AuthOkData,
    AuthOkServerEvent,
    ClientEventV1,
    ConversationMemberChangedData,
    ConversationMemberJoinedServerEvent,
    ConversationMemberLeftServerEvent,
    ConversationMemberRemovedServerEvent,
    ConversationMemberRoleChangedData,
    ConversationMemberRoleChangedServerEvent,
    ConversationUpdatedData,
    ConversationUpdatedServerEvent,
    ErrorServerEvent,
    MessageAckData,
    MessageAckServerEvent,
    MessageCompletedData,
    MessageCompletedServerEvent,
    MessageCreatedData,
    MessageCreatedServerEvent,
    MessageDeltaData,
    MessageDeltaServerEvent,
    MessageFailedData,
    MessageFailedServerEvent,
    MessageObject,
    MessageRecalledData,
    MessageRecalledServerEvent,
    NotificationUnreadData,
    NotificationUnreadServerEvent,
    PingClientEvent,
    PongData,
    PongServerEvent,
    PresenceUpdateData,
    PresenceUpdateServerEvent,
    ReceiptReadData,
    ReceiptReadServerEvent,
    TypingServerData,
    TypingServerEvent,
    WSErrorData,
    WSLimits,
)
from app.modules.users import UserOut

WS_CLOSE_PROTOCOL_ERROR = 4400
WS_CLOSE_AUTH_TIMEOUT = 4401
WS_CLOSE_AUTH_FAILED = 4403
WS_CLOSE_SLOW_CONSUMER = 4408

_client_event_adapter: TypeAdapter[Any] = TypeAdapter(ClientEventV1)


class WSProtocolError(Exception):
    """客户端发来的帧不是合法 v1 事件。"""

    def __init__(
        self,
        message: str = "协议帧不合法",
        *,
        code: str = ErrorCode.VALIDATION_ERROR,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def now_ms() -> int:
    return int(datetime.now(UTC).timestamp() * 1000)


def parse_client_event(raw: Any) -> ClientEventV1:
    """解析并校验客户端事件；失败抛 `WSProtocolError`。"""
    if not isinstance(raw, dict):
        raise WSProtocolError("协议帧必须是 JSON 对象")
    try:
        return _client_event_adapter.validate_python(raw)
    except ValidationError as exc:
        raise WSProtocolError("事件字段不合法") from exc


def make_event[T: BaseModel](
    event_cls: type[T],
    data: BaseModel,
    *,
    reply_to: str | None = None,
) -> T:
    """构造服务端事件模型实例（id / ts / type 自动填充）。"""
    event_type = event_cls.model_fields["type"].default
    payload = {
        "id": uuid.uuid4().hex,
        "ts": now_ms(),
        "type": event_type,
        "data": data,
        "reply_to": reply_to,
    }
    return event_cls.model_validate(payload)


def error_event(
    code: str,
    message: str,
    *,
    retryable: bool = False,
    retry_after_ms: int | None = None,
    detail: dict[str, Any] | None = None,
    reply_to: str | None = None,
) -> ErrorServerEvent:
    return make_event(
        ErrorServerEvent,
        WSErrorData(
            code=code,
            message=message,
            retryable=retryable,
            retry_after_ms=retry_after_ms,
            detail=detail,
        ),
        reply_to=reply_to,
    )


def auth_ok_event(*, user: UserOut, settings: Settings) -> AuthOkServerEvent:
    return make_event(
        AuthOkServerEvent,
        AuthOkData(
            user=user,
            server_time=datetime.now(UTC),
            limits=WSLimits(
                max_message_bytes=settings.ws_max_message_bytes,
                ws_outbox=256,
            ),
        ),
    )


def pong_event(event: PingClientEvent) -> PongServerEvent:
    return make_event(PongServerEvent, PongData(nonce=event.data.nonce), reply_to=event.id)


def message_ack_event(
    *,
    client_msg_id: str,
    message_id: uuid.UUID,
    seq: int,
    created_at: datetime,
    duplicate: bool = False,
    reply_to: str | None = None,
) -> MessageAckServerEvent:
    """发送回执：客户端据此把「发送中」气泡转正，或识别重复发送。"""
    return make_event(
        MessageAckServerEvent,
        MessageAckData(
            client_msg_id=client_msg_id,
            message_id=message_id,
            seq=seq,
            created_at=created_at,
            duplicate=duplicate,
        ),
        reply_to=reply_to,
    )


def message_created_event(message: MessageObject) -> MessageCreatedServerEvent:
    """新消息广播（投递给会话成员的其他连接）。"""
    return make_event(MessageCreatedServerEvent, MessageCreatedData(message=message))


def message_recalled_event(
    *, message_id: uuid.UUID, conversation_id: uuid.UUID, seq: int
) -> MessageRecalledServerEvent:
    """消息撤回通知（即时可见）。

    只带定位信息与最终状态：撤回后正文已清空，客户端据 `seq` 把本地消息改成
    `status=recalled` 即可，无需重传密文。
    """
    return make_event(
        MessageRecalledServerEvent,
        MessageRecalledData(message_id=message_id, conversation_id=conversation_id, seq=seq),
    )


def message_delta_event(
    *,
    run_id: uuid.UUID,
    conversation_id: uuid.UUID,
    draft_id: str,
    bot_id: uuid.UUID,
    index: int,
    chunk: str,
) -> MessageDeltaServerEvent:
    return make_event(
        MessageDeltaServerEvent,
        MessageDeltaData(
            run_id=run_id,
            conversation_id=conversation_id,
            draft_id=draft_id,
            bot_id=bot_id,
            index=index,
            chunk=chunk,
        ),
    )


def message_completed_event(
    *, run_id: uuid.UUID, draft_id: str, message: MessageObject
) -> MessageCompletedServerEvent:
    return make_event(
        MessageCompletedServerEvent,
        MessageCompletedData(run_id=run_id, draft_id=draft_id, message=message),
    )


def message_failed_event(
    *,
    run_id: uuid.UUID,
    conversation_id: uuid.UUID,
    draft_id: str | None,
    code: str,
    message: str,
    retryable: bool,
    retry_after_ms: int | None = None,
    detail: dict[str, Any] | None = None,
    partial: str | None = None,
    attempt: int = 0,
) -> MessageFailedServerEvent:
    return make_event(
        MessageFailedServerEvent,
        MessageFailedData(
            run_id=run_id,
            conversation_id=conversation_id,
            draft_id=draft_id,
            error=WSErrorData(
                code=code,
                message=message,
                retryable=retryable,
                retry_after_ms=retry_after_ms,
                detail=detail,
            ),
            partial=partial,
            attempt=attempt,
        ),
    )


def ai_finalize_required_event(
    *,
    run_id: uuid.UUID,
    conversation_id: uuid.UUID,
    draft_id: str,
    provider: str,
    model: str,
    content: str,
    interrupted: bool = False,
    actor_type: str = "user",
    bot_id: uuid.UUID | None = None,
    bot_name: str | None = None,
) -> AIFinalizeRequiredServerEvent:
    return make_event(
        AIFinalizeRequiredServerEvent,
        AIFinalizeRequiredData(
            run_id=run_id,
            conversation_id=conversation_id,
            draft_id=draft_id,
            provider=provider,
            model=model,
            content=content,
            interrupted=interrupted,
            actor_type=actor_type,
            bot_id=bot_id,
            bot_name=bot_name,
        ),
    )


def receipt_read_event(
    *, conversation_id: uuid.UUID, user_id: uuid.UUID, last_read_seq: int
) -> ReceiptReadServerEvent:
    """已读回执广播。"""
    return make_event(
        ReceiptReadServerEvent,
        ReceiptReadData(
            conversation_id=conversation_id,
            user_id=user_id,
            last_read_seq=last_read_seq,
        ),
    )


def typing_event(
    *, conversation_id: uuid.UUID, user_id: uuid.UUID, state: Literal["start", "stop"]
) -> TypingServerEvent:
    """输入中状态（不落库，仅在线转发）。"""
    return make_event(
        TypingServerEvent,
        TypingServerData(conversation_id=conversation_id, user_id=user_id, state=state),
    )


def presence_update_event(
    *,
    user_id: uuid.UUID,
    online: bool,
    last_seen_at: datetime | None = None,
) -> PresenceUpdateServerEvent:
    """在线状态变化（仅推给有共同会话的成员）。"""
    return make_event(
        PresenceUpdateServerEvent,
        PresenceUpdateData(user_id=user_id, online=online, last_seen_at=last_seen_at),
    )


def conversation_member_joined_event(
    *,
    conversation_id: uuid.UUID,
    member_ids: list[uuid.UUID],
    actor_id: uuid.UUID,
    role: str = "member",
) -> ConversationMemberJoinedServerEvent:
    """成员入群（含重新邀请恢复的成员）。"""
    return make_event(
        ConversationMemberJoinedServerEvent,
        ConversationMemberChangedData(
            conversation_id=conversation_id,
            member_ids=member_ids,
            actor_id=actor_id,
            role=role,
        ),
    )


def conversation_member_left_event(
    *, conversation_id: uuid.UUID, member_id: uuid.UUID, actor_id: uuid.UUID
) -> ConversationMemberLeftServerEvent:
    """本人主动退群；也投递给退群者本人，便于客户端清理会话。"""
    return make_event(
        ConversationMemberLeftServerEvent,
        ConversationMemberChangedData(
            conversation_id=conversation_id,
            member_ids=[member_id],
            actor_id=actor_id,
        ),
    )


def conversation_member_removed_event(
    *, conversation_id: uuid.UUID, member_id: uuid.UUID, actor_id: uuid.UUID
) -> ConversationMemberRemovedServerEvent:
    """被群主/管理员移出；被移除者本人也会收到，用于禁用输入并退出会话。"""
    return make_event(
        ConversationMemberRemovedServerEvent,
        ConversationMemberChangedData(
            conversation_id=conversation_id,
            member_ids=[member_id],
            actor_id=actor_id,
        ),
    )


def conversation_member_role_changed_event(
    *, conversation_id: uuid.UUID, member_id: uuid.UUID, actor_id: uuid.UUID, role: str
) -> ConversationMemberRoleChangedServerEvent:
    return make_event(
        ConversationMemberRoleChangedServerEvent,
        ConversationMemberRoleChangedData(
            conversation_id=conversation_id,
            member_id=member_id,
            actor_id=actor_id,
            role=role,
        ),
    )


def conversation_updated_event(
    *,
    conversation_id: uuid.UUID,
    actor_id: uuid.UUID,
    title: str | None = None,
    avatar_url: str | None = None,
    announcement: str | None = None,
) -> ConversationUpdatedServerEvent:
    """群资料变更（群名 / 头像 / 公告）。"""
    return make_event(
        ConversationUpdatedServerEvent,
        ConversationUpdatedData(
            conversation_id=conversation_id,
            actor_id=actor_id,
            title=title,
            avatar_url=avatar_url,
            announcement=announcement,
        ),
    )


def notification_unread_event(
    *, conversation_id: uuid.UUID, unread: int
) -> NotificationUnreadServerEvent:
    """未读数变化（M3-NOTIFY）：客户端据此更新会话角标 / 触发系统通知。"""
    return make_event(
        NotificationUnreadServerEvent,
        NotificationUnreadData(conversation_id=conversation_id, unread=max(unread, 0)),
    )


def dump(event: BaseModel) -> dict[str, Any]:
    """序列化为可直接 send_json 的 dict。"""
    return event.model_dump(mode="json")


def build_message_object(
    *,
    message_id: uuid.UUID,
    conversation_id: uuid.UUID,
    seq: int,
    created_at: datetime,
    sender_type: str,
    sender_id: uuid.UUID,
    display_name: str,
    avatar_url: str | None,
    content: dict[str, Any],
    client_msg_id: str | None = None,
    reply_to_message_id: uuid.UUID | None = None,
    status: str = "active",
    ai: dict[str, Any] | None = None,
) -> MessageObject:
    """把持久化的消息（密文信封）转成 WS 事件对象；服务端不解密。"""
    return MessageObject(
        id=message_id,
        conversation_id=conversation_id,
        seq=seq,
        sender={
            "type": sender_type,
            "id": sender_id,
            "display_name": display_name,
            "avatar_url": avatar_url,
        },
        kind="text",
        content=CipherEnvelope.model_validate(content),
        client_msg_id=client_msg_id,
        reply_to_message_id=reply_to_message_id,
        created_at=created_at,
        status=status,
        ai=ai,
    )


__all__ = [
    "WS_CLOSE_AUTH_FAILED",
    "WS_CLOSE_AUTH_TIMEOUT",
    "WS_CLOSE_PROTOCOL_ERROR",
    "WS_CLOSE_SLOW_CONSUMER",
    "WSProtocolError",
    "ai_finalize_required_event",
    "auth_ok_event",
    "build_message_object",
    "dump",
    "error_event",
    "error_payload",
    "make_event",
    "message_ack_event",
    "message_completed_event",
    "message_created_event",
    "message_delta_event",
    "message_failed_event",
    "message_recalled_event",
    "notification_unread_event",
    "now_ms",
    "parse_client_event",
    "pong_event",
    "receipt_read_event",
    "typing_event",
]
