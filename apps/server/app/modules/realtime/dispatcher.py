"""领域事件 → WS 推送桥。

为什么用事件总线而不是在网关里直接推送
--------------------------------------
消息既可能从 WS 发（在线聊天），也可能从 REST 发（补发、Bot、离线任务）。
messages 模块在入库后统一发布 `message.created` / `message.read` 领域事件，
realtime 订阅后下发——于是：

- realtime 只依赖 messages 的**公开事件契约**，不碰其内部实现（架构守卫通过）；
- REST 与 WS 两条链路的在线推送行为天然一致；
- 以后接 Redis pub/sub 做多实例，只换 EventBus 实现，这里不用改。

约束：领域事件回调里**不查库**。载荷已带齐渲染所需字段
（发送者展示信息、接收者列表），避免在已提交的事务回调里再开事务。
"""

from __future__ import annotations

import structlog

from app.core.events import DomainEvent, get_event_bus
from app.modules.ai import (
    EVENT_AI_DELTA,
    EVENT_AI_FAILED,
    EVENT_AI_FINALIZE_REQUIRED,
    EVENT_AI_FINALIZED,
    AIDeltaPayload,
    AIFailedPayload,
    AIFinalizedPayload,
    AIFinalizeRequiredPayload,
)
from app.modules.conversations import (
    EVENT_CONVERSATION_UPDATED,
    EVENT_MEMBER_JOINED,
    EVENT_MEMBER_LEFT,
    EVENT_MEMBER_REMOVED,
    EVENT_MEMBER_ROLE_CHANGED,
    ConversationUpdatedPayload,
    MemberJoinedPayload,
    MemberLeftPayload,
    MemberRemovedPayload,
    MemberRoleChangedPayload,
)
from app.modules.messages import (
    EVENT_MESSAGE_CREATED,
    EVENT_MESSAGE_READ,
    EVENT_MESSAGE_RECALLED,
    MessageCreatedPayload,
    MessageReadPayload,
    MessageRecalledPayload,
)
from app.modules.presence import EVENT_PRESENCE_UPDATE, PresenceUpdatePayload
from app.modules.realtime.manager import get_connection_manager
from app.modules.realtime.protocol import (
    ai_finalize_required_event,
    build_message_object,
    conversation_member_joined_event,
    conversation_member_left_event,
    conversation_member_removed_event,
    conversation_member_role_changed_event,
    conversation_updated_event,
    dump,
    message_completed_event,
    message_created_event,
    message_delta_event,
    message_failed_event,
    message_recalled_event,
    notification_unread_event,
    presence_update_event,
    receipt_read_event,
)

logger = structlog.get_logger(__name__)


async def _on_message_created(event: DomainEvent) -> None:
    """新消息 → 投递给会话内其他成员。

    发送者当前连接只接收 `message.ack`（这里不重复投递）；单端登录策略下发送者没有其他在线端，
    多端策略（M3）再决定是否向发送者的其他连接补发。
    """
    payload = event.payload
    if not isinstance(payload, MessageCreatedPayload):
        return

    message = build_message_object(
        message_id=payload.message_id,
        conversation_id=payload.conversation_id,
        seq=payload.seq,
        created_at=payload.created_at,
        sender_type=payload.sender_type,
        sender_id=payload.sender_id,
        display_name=payload.sender_display_name,
        avatar_url=payload.sender_avatar_url,
        content=payload.content,
        client_msg_id=payload.client_msg_id,
        reply_to_message_id=payload.reply_to_message_id,
        status=payload.status,
        ai=payload.ai,
    )
    delivered = await get_connection_manager().send_to_users(
        payload.recipient_ids, dump(message_created_event(message))
    )
    logger.info(
        "ws_message_created_delivered",
        conversation_id=str(payload.conversation_id),
        message_id=str(payload.message_id),
        seq=payload.seq,
        recipients=len(payload.recipient_ids),
        delivered=delivered,
    )

    # 未读数变化（M3-NOTIFY）：所有接收者都要收到，免打扰会话也需要更新角标；
    # 是否弹系统通知由客户端结合 `muted` / 偏好判断。未读数已随事件算好，无需查库。
    for member_id in payload.recipient_ids:
        unread = payload.recipient_unread.get(str(member_id))
        if unread is None or unread <= 0:
            continue
        await get_connection_manager().send_to_user(
            member_id,
            dump(notification_unread_event(conversation_id=payload.conversation_id, unread=unread)),
        )


async def _on_message_recalled(event: DomainEvent) -> None:
    """消息撤回 → 通知其他成员立即把气泡改成「已撤回」。

    撤回不产生新 seq，`/sync/after` 补不到；不推这条事件的话，对方会一直看到原文。
    事件里不带正文（服务端已清空密文），客户端按 `seq` 定位本地消息即可。
    """
    payload = event.payload
    if not isinstance(payload, MessageRecalledPayload):
        return

    payload_data = dump(
        message_recalled_event(
            message_id=payload.message_id,
            conversation_id=payload.conversation_id,
            seq=payload.seq,
        )
    )
    delivered = await get_connection_manager().send_to_users(payload.recipient_ids, payload_data)
    logger.info(
        "ws_message_recalled_delivered",
        conversation_id=str(payload.conversation_id),
        message_id=str(payload.message_id),
        seq=payload.seq,
        recipients=len(payload.recipient_ids),
        delivered=delivered,
    )


async def _on_message_read(event: DomainEvent) -> None:
    """已读游标前进 → 广播 `receipt.read` 给其他成员。"""
    payload = event.payload
    if not isinstance(payload, MessageReadPayload):
        return

    payload_data = dump(
        receipt_read_event(
            conversation_id=payload.conversation_id,
            user_id=payload.user_id,
            last_read_seq=payload.last_read_seq,
        )
    )
    delivered = await get_connection_manager().send_to_users(payload.recipient_ids, payload_data)
    logger.info(
        "ws_receipt_read_delivered",
        conversation_id=str(payload.conversation_id),
        user_id=str(payload.user_id),
        last_read_seq=payload.last_read_seq,
        delivered=delivered,
    )


async def _on_ai_delta(event: DomainEvent) -> None:
    payload = event.payload
    if not isinstance(payload, AIDeltaPayload):
        return
    await get_connection_manager().send_to_users(
        payload.recipient_ids,
        dump(
            message_delta_event(
                run_id=payload.run_id,
                conversation_id=payload.conversation_id,
                draft_id=payload.draft_id,
                bot_id=payload.bot_id,
                index=payload.index,
                chunk=payload.chunk,
            )
        ),
    )


async def _on_ai_finalize_required(event: DomainEvent) -> None:
    payload = event.payload
    if not isinstance(payload, AIFinalizeRequiredPayload):
        return
    await get_connection_manager().send_to_users(
        payload.recipient_ids,
        dump(
            ai_finalize_required_event(
                run_id=payload.run_id,
                conversation_id=payload.conversation_id,
                draft_id=payload.draft_id,
                provider=payload.provider,
                model=payload.model,
                content=payload.content,
                interrupted=payload.interrupted,
                actor_type=payload.actor_type,
                bot_id=payload.bot_id,
                bot_name=payload.bot_name,
            )
        ),
    )


async def _on_ai_failed(event: DomainEvent) -> None:
    payload = event.payload
    if not isinstance(payload, AIFailedPayload):
        return
    await get_connection_manager().send_to_users(
        payload.recipient_ids,
        dump(
            message_failed_event(
                run_id=payload.run_id,
                conversation_id=payload.conversation_id,
                draft_id=payload.draft_id,
                code=payload.error_code,
                message=payload.error_message,
                retryable=payload.retryable,
                partial=payload.partial,
                attempt=payload.attempt,
            )
        ),
    )


async def _on_ai_finalized(event: DomainEvent) -> None:
    payload = event.payload
    if not isinstance(payload, AIFinalizedPayload):
        return
    message = build_message_object(
        message_id=payload.message_id,
        conversation_id=payload.conversation_id,
        seq=payload.seq,
        created_at=payload.created_at,
        sender_type=payload.sender_type,
        sender_id=payload.sender_id,
        display_name=payload.sender_display_name,
        avatar_url=None,
        content=payload.content,
        status=payload.status,
        ai=payload.ai,
    )
    await get_connection_manager().send_to_users(
        payload.recipient_ids,
        dump(
            message_completed_event(
                run_id=payload.run_id,
                draft_id=payload.draft_id,
                message=message,
            )
        ),
    )


async def _on_presence_update(event: DomainEvent) -> None:
    payload = event.payload
    if not isinstance(payload, PresenceUpdatePayload):
        return
    await get_connection_manager().send_to_users(
        payload.recipient_ids,
        dump(
            presence_update_event(
                user_id=payload.user_id,
                online=payload.online,
                last_seen_at=payload.last_seen_at,
            )
        ),
    )


async def _on_member_joined(event: DomainEvent) -> None:
    payload = event.payload
    if not isinstance(payload, MemberJoinedPayload):
        return
    await get_connection_manager().send_to_users(
        payload.recipient_ids,
        dump(
            conversation_member_joined_event(
                conversation_id=payload.conversation_id,
                member_ids=payload.member_ids,
                actor_id=payload.actor_id,
                role=payload.role,
            )
        ),
    )


async def _on_member_left(event: DomainEvent) -> None:
    payload = event.payload
    if not isinstance(payload, MemberLeftPayload):
        return
    await get_connection_manager().send_to_users(
        payload.recipient_ids,
        dump(
            conversation_member_left_event(
                conversation_id=payload.conversation_id,
                member_id=payload.member_id,
                actor_id=payload.actor_id,
            )
        ),
    )


async def _on_member_removed(event: DomainEvent) -> None:
    payload = event.payload
    if not isinstance(payload, MemberRemovedPayload):
        return
    await get_connection_manager().send_to_users(
        payload.recipient_ids,
        dump(
            conversation_member_removed_event(
                conversation_id=payload.conversation_id,
                member_id=payload.member_id,
                actor_id=payload.actor_id,
            )
        ),
    )


async def _on_member_role_changed(event: DomainEvent) -> None:
    payload = event.payload
    if not isinstance(payload, MemberRoleChangedPayload):
        return
    await get_connection_manager().send_to_users(
        payload.recipient_ids,
        dump(
            conversation_member_role_changed_event(
                conversation_id=payload.conversation_id,
                member_id=payload.member_id,
                actor_id=payload.actor_id,
                role=payload.role,
            )
        ),
    )


async def _on_conversation_updated(event: DomainEvent) -> None:
    payload = event.payload
    if not isinstance(payload, ConversationUpdatedPayload):
        return
    await get_connection_manager().send_to_users(
        payload.recipient_ids,
        dump(
            conversation_updated_event(
                conversation_id=payload.conversation_id,
                actor_id=payload.actor_id,
                title=payload.title,
                avatar_url=payload.avatar_url,
                announcement=payload.announcement,
            )
        ),
    )


def register_event_handlers() -> None:
    """应用启动时调用；`create_app` 会先 reset_event_bus，避免重复订阅。"""
    bus = get_event_bus()
    bus.subscribe(EVENT_MESSAGE_CREATED, _on_message_created)
    bus.subscribe(EVENT_MESSAGE_READ, _on_message_read)
    bus.subscribe(EVENT_MESSAGE_RECALLED, _on_message_recalled)
    bus.subscribe(EVENT_AI_DELTA, _on_ai_delta)
    bus.subscribe(EVENT_AI_FINALIZE_REQUIRED, _on_ai_finalize_required)
    bus.subscribe(EVENT_AI_FAILED, _on_ai_failed)
    bus.subscribe(EVENT_AI_FINALIZED, _on_ai_finalized)
    bus.subscribe(EVENT_PRESENCE_UPDATE, _on_presence_update)
    bus.subscribe(EVENT_MEMBER_JOINED, _on_member_joined)
    bus.subscribe(EVENT_MEMBER_LEFT, _on_member_left)
    bus.subscribe(EVENT_MEMBER_REMOVED, _on_member_removed)
    bus.subscribe(EVENT_MEMBER_ROLE_CHANGED, _on_member_role_changed)
    bus.subscribe(EVENT_CONVERSATION_UPDATED, _on_conversation_updated)


def unregister_event_handlers() -> None:
    bus = get_event_bus()
    bus.unsubscribe(EVENT_MESSAGE_CREATED, _on_message_created)
    bus.unsubscribe(EVENT_MESSAGE_READ, _on_message_read)
    bus.unsubscribe(EVENT_MESSAGE_RECALLED, _on_message_recalled)
    bus.unsubscribe(EVENT_AI_DELTA, _on_ai_delta)
    bus.unsubscribe(EVENT_AI_FINALIZE_REQUIRED, _on_ai_finalize_required)
    bus.unsubscribe(EVENT_AI_FAILED, _on_ai_failed)
    bus.unsubscribe(EVENT_AI_FINALIZED, _on_ai_finalized)
    bus.unsubscribe(EVENT_PRESENCE_UPDATE, _on_presence_update)
    bus.unsubscribe(EVENT_MEMBER_JOINED, _on_member_joined)
    bus.unsubscribe(EVENT_MEMBER_LEFT, _on_member_left)
    bus.unsubscribe(EVENT_MEMBER_REMOVED, _on_member_removed)
    bus.unsubscribe(EVENT_MEMBER_ROLE_CHANGED, _on_member_role_changed)
    bus.unsubscribe(EVENT_CONVERSATION_UPDATED, _on_conversation_updated)


__all__ = ["register_event_handlers", "unregister_event_handlers"]
