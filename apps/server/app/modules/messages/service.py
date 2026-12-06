"""消息域业务逻辑：发送（seq 分配 / 幂等）、历史分页、离线补拉、撤回。

不可变与隐私约定
----------------
- 正文写入后不 UPDATE：撤回只清空 `content` 并置 `status=recalled`；
- `content` 是端到端加密信封，服务端**只做结构校验**，任何路径都不解密；
- 离线投递 = 密文入库（本模块）+ 客户端连上后按 `after_seq` 补拉（分页接口）。
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

import structlog
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import ForbiddenError, NotFoundError
from app.core.events import DomainEvent, get_event_bus
from app.modules.conversations import ConversationService, ReadStateOut
from app.modules.messages.events import (
    EVENT_MESSAGE_CREATED,
    EVENT_MESSAGE_READ,
    EVENT_MESSAGE_RECALLED,
    MessageCreatedPayload,
    MessageReadPayload,
    MessageRecalledPayload,
)
from app.modules.messages.models import Message
from app.modules.messages.repository import MessageRepository
from app.modules.messages.schemas import (
    MessageOut,
    MessagePageOut,
    MessageSendRequest,
)
from app.modules.users import User

logger = structlog.get_logger(__name__)

#: 分页大小
DEFAULT_LIMIT = 50
MAX_LIMIT = 100


@dataclass(frozen=True, slots=True)
class SendOutcome:
    """发送结果。

    `duplicate=True` 表示命中 `client_msg_id` 幂等：没有产生新消息、没有发事件，
    `message` 是之前已入库的那条。WS 回执据此告诉客户端「不要重复建气泡」。
    """

    message: MessageOut
    duplicate: bool


class MessageService:
    def __init__(self, session: AsyncSession, settings: Settings) -> None:
        self._session = session
        self._settings = settings
        self._repo = MessageRepository(session)
        self._conversations = ConversationService(session)

    # ----------------------------------------------------------------- 发送
    async def send(
        self, *, user: User, conversation_id: uuid.UUID, payload: MessageSendRequest
    ) -> SendOutcome:
        """发送消息：校验成员 → 幂等查询 → 事务内分配 seq → 入库 → 发事件。"""
        await self._conversations.require_member(
            user=user, conversation_id=conversation_id, action="message.send"
        )

        # 幂等：同一发送者的同一 client_msg_id 只入库一次
        if payload.client_msg_id:
            existing = await self._repo.find_by_client_msg_id(
                sender_type="user",
                sender_id=user.id,
                client_msg_id=payload.client_msg_id,
            )
            if existing is not None:
                return SendOutcome(message=MessageOut.model_validate(existing), duplicate=True)

        now = datetime.now(UTC)
        # seq 由 conversations 模块在行锁内分配（并发下不重号）
        seq = await self._conversations.allocate_seq(conversation_id, at=now)

        message = await self._repo.create(
            conversation_id=conversation_id,
            seq=seq,
            sender_type="user",
            sender_id=user.id,
            sender_display_name=user.display_name,
            sender_avatar_url=user.avatar_url,
            kind=payload.kind,
            content=payload.content.model_dump(),  # 只存密文信封
            client_msg_id=payload.client_msg_id,
            reply_to_message_id=payload.reply_to_message_id,
        )

        # 发送即已读：推进发送者自己的游标，避免把自己的消息算成未读
        await self._conversations.mark_own_read(conversation_id, user.id, seq)

        await self._session.commit()  # 先落库，realtime 才能查到
        recipients = await self._other_member_ids(conversation_id, user.id)
        # 未读数在同一事务/会话内算好，随事件下发（通知模块与 realtime 都不再查库）
        unread_by_member = await self._conversations.unread_by_member(conversation_id)
        await get_event_bus().publish(
            DomainEvent(
                event_type=EVENT_MESSAGE_CREATED,
                payload=MessageCreatedPayload(
                    message_id=message.id,
                    conversation_id=conversation_id,
                    seq=seq,
                    sender_type="user",
                    sender_id=user.id,
                    sender_display_name=user.display_name,
                    sender_avatar_url=user.avatar_url,
                    kind=message.kind,
                    content=message.content,
                    client_msg_id=message.client_msg_id,
                    reply_to_message_id=message.reply_to_message_id,
                    created_at=message.created_at,
                    recipient_ids=recipients,
                    recipient_unread={
                        str(member_id): unread
                        for member_id, (unread, _muted) in unread_by_member.items()
                    },
                    recipient_muted=[
                        member_id
                        for member_id, (_unread, muted) in unread_by_member.items()
                        if muted
                    ],
                    mentions=payload.mentions,
                ),
            )
        )
        return SendOutcome(message=MessageOut.model_validate(message), duplicate=False)

    async def append_principal_message(
        self,
        *,
        conversation_id: uuid.UUID,
        sender_type: str,
        sender_id: uuid.UUID,
        sender_display_name: str,
        sender_avatar_url: str | None,
        client_msg_id: str,
        content: dict[str, object],
        status: str = "active",
        metadata: dict[str, object] | None = None,
        ai_meta: dict[str, object] | None = None,
        read_by_user_id: uuid.UUID | None = None,
    ) -> MessageOut:
        """代表任意主体（system / bot）写入消息。

        **内部接口**：调用方必须已完成授权（用户定稿已校验成员；Bot Run 由
        `AIRunService` 校验会话与运行归属），本方法不再做用户成员校验。
        `read_by_user_id` 用于把该用户的已读游标推进到本条（Bot 运行可能没有用户）。
        """
        existing = await self._repo.find_by_client_msg_id(
            sender_type=sender_type,
            sender_id=sender_id,
            client_msg_id=client_msg_id,
        )
        if existing is not None:
            return MessageOut.model_validate(existing)

        now = datetime.now(UTC)
        seq = await self._conversations.allocate_seq(conversation_id, at=now)
        message = await self._repo.create(
            conversation_id=conversation_id,
            seq=seq,
            sender_type=sender_type,
            sender_id=sender_id,
            sender_display_name=sender_display_name,
            sender_avatar_url=sender_avatar_url,
            kind="text",
            content=content,
            client_msg_id=client_msg_id,
            reply_to_message_id=None,
            status=status,
            meta=metadata,
        )
        if read_by_user_id is not None:
            await self._conversations.mark_own_read(conversation_id, read_by_user_id, seq)
        await self._session.commit()

        recipients = await self._conversations.get_user_member_ids(conversation_id)
        unread_by_member = await self._conversations.unread_by_member(conversation_id)
        await get_event_bus().publish(
            DomainEvent(
                event_type=EVENT_MESSAGE_CREATED,
                payload=MessageCreatedPayload(
                    message_id=message.id,
                    conversation_id=conversation_id,
                    seq=seq,
                    sender_type=sender_type,
                    sender_id=sender_id,
                    sender_display_name=sender_display_name,
                    sender_avatar_url=sender_avatar_url,
                    kind=message.kind,
                    content=message.content,
                    client_msg_id=client_msg_id,
                    created_at=message.created_at,
                    status=status,
                    ai=ai_meta,
                    recipient_ids=recipients,
                    recipient_unread={
                        str(member_id): unread
                        for member_id, (unread, _muted) in unread_by_member.items()
                    },
                    recipient_muted=[
                        member_id
                        for member_id, (_unread, muted) in unread_by_member.items()
                        if muted
                    ],
                ),
            )
        )
        return MessageOut.model_validate(message)

    async def append_external_message(
        self,
        *,
        user: User,
        conversation_id: uuid.UUID,
        sender_type: str,
        sender_id: uuid.UUID,
        sender_display_name: str,
        sender_avatar_url: str | None,
        client_msg_id: str,
        content: dict[str, object],
        status: str = "active",
        metadata: dict[str, object] | None = None,
        ai_meta: dict[str, object] | None = None,
    ) -> MessageOut:
        """代表 AI/系统主体写入经客户端加密的正式消息（用户定稿路径）。

        E2EE 下服务端无法自行生成密文，因此用户 AI run 的定稿由触发者提交
        `CipherEnvelope`；本方法负责成员校验、seq 分配、落库和事件发布。
        """
        await self._conversations.require_member(
            user=user, conversation_id=conversation_id, action="message.send"
        )
        return await self.append_principal_message(
            conversation_id=conversation_id,
            sender_type=sender_type,
            sender_id=sender_id,
            sender_display_name=sender_display_name,
            sender_avatar_url=sender_avatar_url,
            client_msg_id=client_msg_id,
            content=content,
            status=status,
            metadata=metadata,
            ai_meta=ai_meta,
            read_by_user_id=user.id,
        )

    async def list_recent_for_bot(
        self, *, conversation_id: uuid.UUID, limit: int = 20
    ) -> list[MessageOut]:
        """Bot 上下文解密用：返回最近 `limit` 条消息（按 seq 升序）。

        **内部接口**：只给 AI Worker 的 Bot 加密适配器使用；普通 HTTP 接口
        必须走带成员校验的 `list_page`。
        """
        count = max(1, min(limit, MAX_LIMIT))
        rows = await self._repo.list_before(conversation_id, None, count)
        return [MessageOut.model_validate(row) for row in rows]

    # ----------------------------------------------------------------- 历史
    async def list_page(
        self,
        *,
        user: User,
        conversation_id: uuid.UUID,
        before_seq: int | None = None,
        after_seq: int | None = None,
        limit: int = DEFAULT_LIMIT,
    ) -> MessagePageOut:
        """历史分页 / 离线补拉。

        - `after_seq`：取更新的消息（离线期间收到的密文在这里补拉）
        - `before_seq`：往前翻历史
        - 都不传：返回最新一页
        """
        conversation, _member = await self._conversations.require_member(
            user=user, conversation_id=conversation_id, action="message.read"
        )
        limit = max(1, min(limit, MAX_LIMIT))

        if after_seq is not None:
            rows = await self._repo.list_after(conversation_id, after_seq, limit)
            has_more = len(rows) > limit
            rows = rows[:limit]
        else:
            rows = await self._repo.list_before(conversation_id, before_seq, limit)
            has_more = len(rows) > limit
            rows = rows[-limit:] if has_more else rows

        next_before_seq = rows[0].seq if rows else before_seq
        return MessagePageOut(
            items=[MessageOut.model_validate(row) for row in rows],
            has_more=has_more,
            latest_seq=conversation.last_seq,
            next_before_seq=next_before_seq,
        )

    async def list_after_unchecked(
        self,
        *,
        conversation_id: uuid.UUID,
        after_seq: int,
        limit: int,
    ) -> tuple[list[MessageOut], bool]:
        """同步专用补拉：调用方（sync）已通过 list_for_user 确认成员关系。

        避免每条会话再走一次 require_member（2 次查询）——这是 sync/after
        在会话数多时的 N+1 热点。**不得**用于普通 HTTP 接口。
        """
        limit = max(1, min(limit, MAX_LIMIT))
        rows = await self._repo.list_after(conversation_id, after_seq, limit)
        has_more = len(rows) > limit
        return [MessageOut.model_validate(row) for row in rows[:limit]], has_more

    # ----------------------------------------------------------------- 已读
    async def mark_read(self, *, user: User, conversation_id: uuid.UUID, seq: int) -> ReadStateOut:
        """更新已读游标（委托 conversations 维护）并发布 message.read 事件。"""
        state = await self._conversations.mark_read(
            user=user, conversation_id=conversation_id, seq=seq
        )
        recipients = await self._other_member_ids(conversation_id, user.id)
        await get_event_bus().publish(
            DomainEvent(
                event_type=EVENT_MESSAGE_READ,
                payload=MessageReadPayload(
                    conversation_id=conversation_id,
                    user_id=user.id,
                    last_read_seq=state.last_read_seq,
                    recipient_ids=recipients,
                ),
            )
        )
        return state

    # ----------------------------------------------------------------- 撤回
    async def recall(self, *, user: User, message_id: uuid.UUID) -> MessageOut:
        message = await self._repo.get(message_id)
        if message is None or message.deleted_at is not None:
            raise NotFoundError("消息不存在")

        _conversation, member = await self._conversations.require_member(
            user=user, conversation_id=message.conversation_id, action="message.recall"
        )
        if message.sender_id != user.id and member.role not in {"owner", "admin"}:
            raise ForbiddenError("只能撤回自己发送的消息")
        if message.sender_id == user.id:
            elapsed = (datetime.now(UTC) - message.created_at).total_seconds()
            window = self._settings.message_recall_window_seconds
            if elapsed > window:
                raise ForbiddenError(f"超过可撤回时限（{window} 秒）")

        # 清空密文正文，保留元数据（审计需要知道"这条被撤回了"）
        message.content = {}
        message.status = "recalled"
        message.edited_at = datetime.now(UTC)
        await self._repo.flush()
        await self._session.commit()

        # 撤回不产生新 seq，`/sync/after` 无法补到，必须实时广播给其他成员。
        # 接收者按「会话内除操作者外的其他人类用户」计算：撤回是操作者对整条消息的状态变更，
        # 与谁发的无关（owner/admin 撤他人消息时，原发送者也需要收到）。
        recipient_ids = await self._other_member_ids(message.conversation_id, user.id)

        await get_event_bus().publish(
            DomainEvent(
                event_type=EVENT_MESSAGE_RECALLED,
                payload=MessageRecalledPayload(
                    message_id=message.id,
                    conversation_id=message.conversation_id,
                    seq=message.seq,
                    sender_id=message.sender_id,
                    recipient_ids=recipient_ids,
                ),
            )
        )
        return MessageOut.model_validate(message)

    # ----------------------------------------------------------------- 内部
    async def _other_member_ids(
        self, conversation_id: uuid.UUID, sender_id: uuid.UUID
    ) -> list[uuid.UUID]:
        """会话内除发送者外的人类用户 ID（供 realtime 决定推送对象）。"""
        members = await self._conversations.get_user_member_ids(conversation_id)
        return [member_id for member_id in members if member_id != sender_id]


__all__ = ["DEFAULT_LIMIT", "MAX_LIMIT", "Message", "MessageService"]
