"""会话域数据访问层（只做 SQL，不含业务判断）。"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.modules.conversations.models import Conversation, ConversationMember


class ConversationRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    # ----------------------------------------------------------------- 会话
    async def get(self, conversation_id: uuid.UUID) -> Conversation | None:
        return await self._session.get(Conversation, conversation_id)

    async def get_active(self, conversation_id: uuid.UUID) -> Conversation | None:
        conversation = await self._session.get(Conversation, conversation_id)
        if conversation is None or conversation.deleted_at is not None:
            return None
        return conversation

    async def lock(self, conversation_id: uuid.UUID) -> Conversation | None:
        """取行级写锁（PG 生效；SQLite 写事务本身串行）。

        消息模块在事务内分配 `seq` 前调用，保证并发下不重号不跳号。
        """
        statement = select(Conversation).where(Conversation.id == conversation_id).with_for_update()
        return (await self._session.execute(statement)).scalar_one_or_none()

    async def create(
        self,
        *,
        type_: str,
        owner_id: uuid.UUID | None,
        title: str | None = None,
    ) -> Conversation:
        conversation = Conversation(
            id=uuid.uuid4(),
            type=type_,
            title=title,
            owner_id=owner_id,
            last_seq=0,
            meta={},
        )
        self._session.add(conversation)
        await self._session.flush()
        return conversation

    # ----------------------------------------------------------------- 成员
    async def get_member(
        self,
        conversation_id: uuid.UUID,
        principal_type: str,
        principal_id: uuid.UUID,
    ) -> ConversationMember | None:
        statement = select(ConversationMember).where(
            ConversationMember.conversation_id == conversation_id,
            ConversationMember.principal_type == principal_type,
            ConversationMember.principal_id == principal_id,
        )
        return (await self._session.execute(statement)).scalar_one_or_none()

    async def list_members(self, conversation_id: uuid.UUID) -> list[ConversationMember]:
        statement = (
            select(ConversationMember)
            .where(ConversationMember.conversation_id == conversation_id)
            .order_by(ConversationMember.joined_at)
        )
        return list((await self._session.execute(statement)).scalars())

    async def add_member(
        self,
        *,
        conversation_id: uuid.UUID,
        principal_type: str,
        principal_id: uuid.UUID,
        role: str,
    ) -> ConversationMember:
        member = ConversationMember(
            conversation_id=conversation_id,
            principal_type=principal_type,
            principal_id=principal_id,
            role=role,
            last_read_seq=0,
        )
        self._session.add(member)
        await self._session.flush()
        return member

    async def list_for_principal(
        self, principal_type: str, principal_id: uuid.UUID
    ) -> list[tuple[Conversation, ConversationMember]]:
        """当前主体参与的、未退出的会话，按最近活跃排序。"""
        statement = (
            select(Conversation, ConversationMember)
            .join(
                ConversationMember,
                ConversationMember.conversation_id == Conversation.id,
            )
            .where(
                ConversationMember.principal_type == principal_type,
                ConversationMember.principal_id == principal_id,
                ConversationMember.left_at.is_(None),
                Conversation.deleted_at.is_(None),
            )
            .order_by(func.coalesce(Conversation.last_message_at, Conversation.created_at).desc())
        )
        rows = (await self._session.execute(statement)).all()
        return [(row[0], row[1]) for row in rows]

    async def find_direct(self, user_a: uuid.UUID, user_b: uuid.UUID) -> Conversation | None:
        """两人之间的单聊（双方均未退出）。"""
        statement = (
            select(Conversation)
            .where(
                Conversation.type == "direct",
                Conversation.deleted_at.is_(None),
                Conversation.id.in_(
                    select(ConversationMember.conversation_id).where(
                        ConversationMember.principal_type == "user",
                        ConversationMember.principal_id == user_a,
                        ConversationMember.left_at.is_(None),
                    )
                ),
                Conversation.id.in_(
                    select(ConversationMember.conversation_id).where(
                        ConversationMember.principal_type == "user",
                        ConversationMember.principal_id == user_b,
                        ConversationMember.left_at.is_(None),
                    )
                ),
            )
            .limit(1)
        )
        return (await self._session.execute(statement)).scalar_one_or_none()

    # ----------------------------------------------------------------- 偏好
    async def update_member_prefs(
        self,
        member: ConversationMember,
        *,
        last_read_seq: int | None = None,
        pinned_at: datetime | None = None,
        muted_until: datetime | None = None,
        set_pinned: bool = False,
        set_muted: bool = False,
    ) -> ConversationMember:
        if last_read_seq is not None:
            member.last_read_seq = last_read_seq
        if set_pinned:
            member.pinned_at = pinned_at
        if set_muted:
            member.muted_until = muted_until
        await self._session.flush()
        return member

    async def last_messages(self, conversation_ids: list[uuid.UUID]) -> dict[uuid.UUID, object]:
        """批量取每个会话 seq 最大的那条消息（排除已删除）。

        说明：这是**跨模块只读投影**——会话列表需要"最后一条消息"，但
        conversations 不能反向依赖 messages 服务（会形成循环依赖），因此这里
        通过模型聚合入口 `app.models` 取 Message 模型做一次聚合查询。
        等 M1-SYNC 落地后可把该读模型迁到 sync 模块。
        """
        if not conversation_ids:
            return {}
        from app.models import Message  # 延迟导入：避免 conversations→messages 的导入环

        latest = (
            select(
                Message.conversation_id.label("conversation_id"),
                func.max(Message.seq).label("max_seq"),
            )
            .where(
                Message.conversation_id.in_(conversation_ids),
                Message.deleted_at.is_(None),
            )
            .group_by(Message.conversation_id)
            .subquery()
        )
        statement = select(Message).join(
            latest,
            (Message.conversation_id == latest.c.conversation_id)
            & (Message.seq == latest.c.max_seq),
        )
        rows = list((await self._session.execute(statement)).scalars())
        return {row.conversation_id: row for row in rows}

    async def has_shared_conversation(self, user_a: uuid.UUID, user_b: uuid.UUID) -> bool:
        """两人是否在同一个未退出的会话里（presence 查询授权用）。"""
        first = aliased(ConversationMember)
        second = aliased(ConversationMember)
        statement = (
            select(first.conversation_id)
            .join(second, second.conversation_id == first.conversation_id)
            .where(
                first.principal_type == "user",
                first.principal_id == user_a,
                first.left_at.is_(None),
                second.principal_type == "user",
                second.principal_id == user_b,
                second.left_at.is_(None),
            )
            .limit(1)
        )
        return (await self._session.execute(statement)).first() is not None

    async def peer_user_ids(self, user_id: uuid.UUID) -> list[uuid.UUID]:
        """与该用户有共同会话的活跃用户（presence 广播与联系人在线列表范围）。"""
        mine = (
            select(ConversationMember.conversation_id)
            .join(Conversation, Conversation.id == ConversationMember.conversation_id)
            .where(
                Conversation.deleted_at.is_(None),
                ConversationMember.principal_type == "user",
                ConversationMember.principal_id == user_id,
                ConversationMember.left_at.is_(None),
            )
        )
        statement = (
            select(ConversationMember.principal_id)
            .where(
                ConversationMember.conversation_id.in_(mine),
                ConversationMember.principal_type == "user",
                ConversationMember.left_at.is_(None),
            )
            .distinct()
        )
        return list((await self._session.execute(statement)).scalars().all())

    async def list_direct_peer_conversations(
        self, user_id: uuid.UUID
    ) -> dict[uuid.UUID, uuid.UUID]:
        """返回当前用户所有活跃单聊对应的 `{对方 user_id: conversation_id}` 映射。"""
        mine = aliased(ConversationMember)
        peer = aliased(ConversationMember)
        statement = (
            select(peer.principal_id, Conversation.id)
            .join(mine, mine.conversation_id == Conversation.id)
            .join(peer, peer.conversation_id == Conversation.id)
            .where(
                Conversation.deleted_at.is_(None),
                Conversation.type == "direct",
                mine.principal_type == "user",
                mine.principal_id == user_id,
                mine.left_at.is_(None),
                peer.principal_type == "user",
                peer.principal_id != user_id,
                peer.left_at.is_(None),
            )
        )
        rows = (await self._session.execute(statement)).all()
        return {peer_id: conv_id for peer_id, conv_id in rows}

    async def flush(self) -> None:
        await self._session.flush()
