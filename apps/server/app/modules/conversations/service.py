"""会话域业务逻辑：创建（单聊去重）、列表、成员管理、偏好、已读游标。

权限：所有入口先过 `core/authz` 再动数据；非成员 403，会话不存在 404
（对应 TODO M1-CONV 的验收标准）。
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.core import authz
from app.core.errors import ConflictError, ForbiddenError, NotFoundError, ValidationError
from app.core.events import DomainEvent, get_event_bus
from app.modules.conversations.events import (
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
from app.modules.conversations.models import Conversation, ConversationMember
from app.modules.conversations.repository import ConversationRepository
from app.modules.conversations.schemas import (
    ConversationCreateRequest,
    ConversationListOut,
    ConversationOut,
    ConversationUpdateRequest,
    LastMessageOut,
    MemberOut,
    ReadStateOut,
)
from app.modules.users import User, UserService

#: `muted=true` 时的默认免打扰时长
_DEFAULT_MUTE_HOURS = 8
#: 群成员上限（M3-GROUP-1 的保护措施，防止误拉超大群）
_MAX_GROUP_MEMBERS = 200


class ConversationService:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session
        self._repo = ConversationRepository(session)
        self._users = UserService(session)

    # ----------------------------------------------------------------- 查询
    async def list_for_user(self, user: User) -> ConversationListOut:
        rows = await self._repo.list_for_principal("user", user.id)
        # 列表聚合：一次查询取回所有会话的最后一条消息（避免 N+1）
        last_messages = await self._repo.last_messages(
            [conversation.id for conversation, _ in rows]
        )
        items = [
            self._to_out(conversation, member, last_messages.get(conversation.id))
            for conversation, member in rows
        ]
        items.sort(key=lambda item: item.pinned, reverse=True)  # 置顶优先，其余保持时间序
        return ConversationListOut(items=items, total=len(items))

    async def get_for_user(self, *, user: User, conversation_id: uuid.UUID) -> ConversationOut:
        conversation, member = await self.require_member(
            user=user, conversation_id=conversation_id, action="conversation.read"
        )
        last = await self._repo.last_messages([conversation.id])
        return self._to_out(conversation, member, last.get(conversation.id))

    async def get_members_for_user(
        self, *, user: User, conversation_id: uuid.UUID
    ) -> list[MemberOut]:
        await self.require_member(
            user=user, conversation_id=conversation_id, action="conversation.read"
        )
        members = await self._repo.list_members(conversation_id)
        return [MemberOut.model_validate(member) for member in members]

    # ----------------------------------------------------------------- 创建
    async def create(self, *, user: User, payload: ConversationCreateRequest) -> ConversationOut:
        target_ids = [member_id for member_id in payload.member_ids if member_id != user.id]
        if not target_ids:
            msg = "至少要指定一个其他用户"
            raise ValidationError(msg)

        for target_id in target_ids:
            target = await self._users.find_by_id(target_id)
            if target is None:
                raise NotFoundError(f"用户不存在: {target_id}")
            if target.status != "active":
                raise ConflictError(f"用户不可用: {target.display_name}")

        conversation: Conversation
        if payload.type == "direct":
            existing = await self._repo.find_direct(user.id, target_ids[0])
            if existing is not None:  # 幂等：已有单聊直接复用
                member = await self._repo.get_member(existing.id, "user", user.id)
                if member is not None:
                    return self._to_out(existing, member)
            conversation = await self._repo.create(type_="direct", owner_id=user.id, title=None)
            await self._repo.add_member(
                conversation_id=conversation.id,
                principal_type="user",
                principal_id=user.id,
                role="member",
            )
            await self._repo.add_member(
                conversation_id=conversation.id,
                principal_type="user",
                principal_id=target_ids[0],
                role="member",
            )
        elif payload.type == "group":
            conversation = await self._repo.create(
                type_="group", owner_id=user.id, title=(payload.title or "").strip()
            )
            await self._repo.add_member(
                conversation_id=conversation.id,
                principal_type="user",
                principal_id=user.id,
                role="owner",
            )
            for target_id in target_ids:
                await self._repo.add_member(
                    conversation_id=conversation.id,
                    principal_type="user",
                    principal_id=target_id,
                    role="member",
                )
        else:
            raise ValidationError(f"暂不支持创建 {payload.type} 会话")

        await self._repo.flush()
        await self._session.commit()
        member = await self._repo.get_member(conversation.id, "user", user.id)
        if member is None:  # pragma: no cover - 创建流程必然写入成员行
            raise NotFoundError("会话创建后未找到成员记录")
        return self._to_out(conversation, member)

    # ----------------------------------------------------------------- 更新
    async def update(
        self, *, user: User, conversation_id: uuid.UUID, payload: ConversationUpdateRequest
    ) -> ConversationOut:
        conversation, member = await self.require_member(
            user=user, conversation_id=conversation_id, action="conversation.read"
        )

        changed: dict[str, object] = {}
        if payload.title is not None:
            authz.require(member.role, "conversation.update")
            conversation.title = payload.title.strip()
            changed["title"] = conversation.title
        if payload.avatar_url is not None:
            authz.require(member.role, "conversation.update")
            conversation.avatar_url = payload.avatar_url
            changed["avatar_url"] = payload.avatar_url
        if payload.announcement is not None:
            authz.require(member.role, "conversation.update")
            meta = dict(conversation.meta or {})
            meta["announcement"] = payload.announcement
            conversation.meta = meta
            changed["announcement"] = payload.announcement

        now = datetime.now(UTC)
        if payload.pinned is not None:
            authz.require(member.role, "member.pin")
            await self._repo.update_member_prefs(
                member, pinned_at=now if payload.pinned else None, set_pinned=True
            )
        if payload.muted is not None:
            await self._repo.update_member_prefs(
                member,
                muted_until=(now + timedelta(hours=_DEFAULT_MUTE_HOURS)) if payload.muted else None,
                set_muted=True,
            )

        await self._repo.flush()
        await self._session.commit()
        if changed:
            # updated_at 由数据库 onupdate 生成，UPDATE 后属性会过期；
            # 异步会话里必须在 async 上下文刷新，否则序列化时触发懒加载报 MissingGreenlet。
            await self._session.refresh(conversation)
            recipients = await self._event_recipients(conversation.id)
            await get_event_bus().publish(
                DomainEvent(
                    event_type=EVENT_CONVERSATION_UPDATED,
                    payload=ConversationUpdatedPayload(
                        conversation_id=conversation.id,
                        actor_id=user.id,
                        title=changed.get("title"),
                        avatar_url=changed.get("avatar_url"),
                        announcement=changed.get("announcement"),
                        recipient_ids=recipients,
                    ),
                )
            )
        return self._to_out(conversation, member)

    # ----------------------------------------------------------------- 成员
    async def add_members(
        self, *, user: User, conversation_id: uuid.UUID, member_ids: list[uuid.UUID]
    ) -> ConversationOut:
        conversation, member = await self.require_member(
            user=user, conversation_id=conversation_id, action="conversation.read"
        )
        authz.require(member.role, "conversation.member_add")
        if conversation.type != "group":
            raise ConflictError("只有群聊支持邀请成员（单聊请直接建会话）")
        # 同一请求里重复的 ID 只处理一次：旧实现会在复合主键上触发 IntegrityError（500）
        member_ids = list(dict.fromkeys(member_ids))
        existing = await self._repo.list_members(conversation_id)
        rows_by_id = {
            member.principal_id: member for member in existing if member.principal_type == "user"
        }
        active_ids = {mid for mid, row in rows_by_id.items() if row.left_at is None}
        newcomers = [mid for mid in member_ids if mid not in active_ids]
        if len(active_ids) + len(newcomers) > _MAX_GROUP_MEMBERS:
            raise ConflictError(f"群成员上限 {_MAX_GROUP_MEMBERS} 人")

        now = datetime.now(UTC)
        for target_id in member_ids:
            row = rows_by_id.get(target_id)
            if row is not None and row.left_at is None:
                continue  # 已在会话中，幂等跳过
            if row is not None:
                # 曾经退出/被移出：重新激活，而不是当成「已存在」跳过
                row.left_at = None
                row.joined_at = now
                continue
            if await self._users.find_by_id(target_id) is None:
                raise NotFoundError(f"用户不存在: {target_id}")
            await self._repo.add_member(
                conversation_id=conversation_id,
                principal_type="user",
                principal_id=target_id,
                role="member",
            )
        await self._repo.flush()
        await self._session.commit()
        if newcomers:
            recipients = await self._event_recipients(conversation_id)
            await get_event_bus().publish(
                DomainEvent(
                    event_type=EVENT_MEMBER_JOINED,
                    payload=MemberJoinedPayload(
                        conversation_id=conversation_id,
                        actor_id=user.id,
                        member_ids=newcomers,
                        recipient_ids=recipients,
                    ),
                )
            )
        return self._to_out(conversation, member)

    async def remove_member(
        self, *, user: User, conversation_id: uuid.UUID, member_id: uuid.UUID
    ) -> None:
        _conversation, member = await self.require_member(
            user=user, conversation_id=conversation_id, action="conversation.read"
        )
        if member_id != user.id:
            authz.require(member.role, "conversation.member_remove")
        target = await self._repo.get_member(conversation_id, "user", member_id)
        if target is None or target.left_at is not None:
            raise NotFoundError("成员不存在")
        if target.role == "owner":
            raise ConflictError("不能移除群主；如需转让请先变更角色")
        target.left_at = datetime.now(UTC)
        await self._repo.flush()
        await self._session.commit()
        is_self_leave = member_id == user.id
        recipients = await self._event_recipients(conversation_id, member_id)
        await get_event_bus().publish(
            DomainEvent(
                event_type=EVENT_MEMBER_LEFT if is_self_leave else EVENT_MEMBER_REMOVED,
                payload=(
                    MemberLeftPayload(
                        conversation_id=conversation_id,
                        member_id=member_id,
                        actor_id=user.id,
                        recipient_ids=recipients,
                    )
                    if is_self_leave
                    else MemberRemovedPayload(
                        conversation_id=conversation_id,
                        member_id=member_id,
                        actor_id=user.id,
                        recipient_ids=recipients,
                    )
                ),
            )
        )

    async def update_member_role(
        self,
        *,
        user: User,
        conversation_id: uuid.UUID,
        member_id: uuid.UUID,
        role: str,
    ) -> MemberOut:
        """调整成员角色（仅群主；不能改群主本人）。"""
        conversation, actor = await self.require_member(
            user=user, conversation_id=conversation_id, action="conversation.read"
        )
        authz.require(actor.role, "member.role_change")
        if conversation.type != "group":
            raise ConflictError("只有群聊支持角色调整")
        if role not in authz.ASSIGNABLE_ROLES:
            raise ValidationError(f"不支持的角色: {role}")
        target = await self._repo.get_member(conversation_id, "user", member_id)
        if target is None or target.left_at is not None:
            raise NotFoundError("成员不存在")
        if target.role == "owner":
            raise ConflictError("不能修改群主角色")
        target.role = role
        await self._repo.flush()
        await self._session.commit()
        recipients = await self._event_recipients(conversation_id, member_id)
        await get_event_bus().publish(
            DomainEvent(
                event_type=EVENT_MEMBER_ROLE_CHANGED,
                payload=MemberRoleChangedPayload(
                    conversation_id=conversation_id,
                    member_id=member_id,
                    actor_id=user.id,
                    role=role,
                    recipient_ids=recipients,
                ),
            )
        )
        return MemberOut.model_validate(target)

    # ----------------------------------------------------------------- 已读
    async def mark_read(self, *, user: User, conversation_id: uuid.UUID, seq: int) -> ReadStateOut:
        conversation, member = await self.require_member(
            user=user, conversation_id=conversation_id, action="message.read"
        )
        new_seq = max(member.last_read_seq, min(seq, conversation.last_seq))  # 只前进
        await self._repo.update_member_prefs(member, last_read_seq=new_seq)
        await self._session.commit()
        return ReadStateOut(
            conversation_id=conversation.id,
            last_read_seq=new_seq,
            unread=max(conversation.last_seq - new_seq, 0),
        )

    # ----------------------------------------------------------------- 供消息模块使用
    async def allocate_seq(self, conversation_id: uuid.UUID, *, at: datetime) -> int:
        """在事务内分配会话的下一个 seq（行锁），同步刷新 last_message_at。

        消息模块只通过本方法拿 seq，不直接碰 conversations 表。
        """
        conversation = await self._repo.lock(conversation_id)
        if conversation is None:
            raise NotFoundError("会话不存在")
        conversation.last_seq += 1
        conversation.last_message_at = at
        await self._repo.flush()
        return conversation.last_seq

    async def has_shared_conversation(self, user_a: uuid.UUID, user_b: uuid.UUID) -> bool:
        """两人是否在同一个未退出的会话里。"""
        return await self._repo.has_shared_conversation(user_a, user_b)

    async def peer_user_ids(self, user_id: uuid.UUID) -> list[uuid.UUID]:
        """与该用户有共同会话的活跃用户 ID。"""
        return await self._repo.peer_user_ids(user_id)

    async def list_direct_peer_conversations(
        self, user_id: uuid.UUID
    ) -> dict[uuid.UUID, uuid.UUID]:
        """返回当前用户所有活跃单聊的 `{对方 user_id: conversation_id}` 映射。"""
        return await self._repo.list_direct_peer_conversations(user_id)

    async def require_active(self, conversation_id: uuid.UUID) -> Conversation:
        """校验会话存在且未删除（Bot 运行不需要用户成员校验）。"""
        conversation = await self._repo.get_active(conversation_id)
        if conversation is None:
            raise NotFoundError("会话不存在")
        return conversation

    async def get_user_member_ids(self, conversation_id: uuid.UUID) -> list[uuid.UUID]:
        """会话内未退出的**人类用户**成员 ID（供 realtime 推送、未读统计）。"""
        members = await self._repo.list_members(conversation_id)
        return [
            member.principal_id
            for member in members
            if member.left_at is None and member.principal_type == "user"
        ]

    async def get_bot_member_ids(self, conversation_id: uuid.UUID) -> list[uuid.UUID]:
        """会话内未退出的**Bot** 成员 ID（供 M2 Bot 触发策略使用）。"""
        members = await self._repo.list_members(conversation_id)
        return [
            member.principal_id
            for member in members
            if member.left_at is None and member.principal_type == "bot"
        ]

    async def require_bot_member(self, conversation_id: uuid.UUID, bot_id: uuid.UUID) -> None:
        """校验 Bot 是该会话的活跃成员（M2-BOT 绑定/解绑时维护该成员行）。

        Bot 运行入口只有一个内部令牌，若不再校验「Bot ↔ 会话」绑定，
        持令牌方就能对任意会话以任意 Bot 身份发言。
        """
        member = await self._repo.get_member(conversation_id, "bot", bot_id)
        if member is None or member.left_at is not None:
            raise ForbiddenError("Bot 不在该会话中")

    async def mark_own_read(self, conversation_id: uuid.UUID, user_id: uuid.UUID, seq: int) -> int:
        """把发送者自己的已读游标推进到刚发出的消息（「发送即已读」）。

        不这么做的话，自己发的消息会被 `last_seq - last_read_seq` 算成自己的未读，
        桌面角标与 `GET /notifications/summary` 都会虚高。
        只 flush 不 commit，由调用方（messages 服务）统一提交。
        """
        member = await self._repo.get_member(conversation_id, "user", user_id)
        if member is None or member.left_at is not None:
            return 0
        if seq > member.last_read_seq:
            await self._repo.update_member_prefs(member, last_read_seq=seq)
        return member.last_read_seq

    async def unread_by_member(
        self, conversation_id: uuid.UUID
    ) -> dict[uuid.UUID, tuple[int, bool]]:
        """会话内每个未退出用户的（未读数, 是否免打扰）。

        供消息服务在落库后一次性算好，随领域事件下发给通知模块——
        realtime 回调因此不需要再查库（避免在已提交事务的回调里开新事务）。
        """
        conversation = await self._repo.get_active(conversation_id)
        if conversation is None:
            return {}
        members = await self._repo.list_members(conversation_id)
        now = datetime.now(UTC)
        return {
            member.principal_id: (
                max(conversation.last_seq - member.last_read_seq, 0),
                member.muted_until is not None and member.muted_until > now,
            )
            for member in members
            if member.left_at is None and member.principal_type == "user"
        }

    # ----------------------------------------------------------------- 内部
    async def require_member(
        self,
        *,
        user: User,
        conversation_id: uuid.UUID,
        action: str = "conversation.read",
    ) -> tuple[Conversation, ConversationMember]:
        """校验「当前用户是成员且具备动作权限」（user principal 的便捷封装）。"""
        return await self.require_principal(
            principal_type="user",
            principal_id=user.id,
            conversation_id=conversation_id,
            action=action,
        )

    async def require_principal(
        self,
        *,
        principal_type: str,
        principal_id: uuid.UUID,
        conversation_id: uuid.UUID,
        action: str = "conversation.read",
    ) -> tuple[Conversation, ConversationMember]:
        """校验「该主体是成员且具备动作权限」，返回 (会话, 成员行)。

        `principal_type` 为 `user` / `bot` / `system` 之一；成员行是权限与已读游标的
        唯一事实源，这里不额外校验主体是否在 `bots` 表存在（由后续 Bot 模块负责）。
        """
        conversation = await self._repo.get_active(conversation_id)
        if conversation is None:
            raise NotFoundError("会话不存在")
        member = await self._repo.get_member(conversation_id, principal_type, principal_id)
        if member is None or member.left_at is not None:
            raise ForbiddenError("你不是该会话的成员")
        authz.require(member.role, action)
        return conversation, member

    async def _event_recipients(
        self, conversation_id: uuid.UUID, *extra: uuid.UUID
    ) -> list[uuid.UUID]:
        """成员/群资料事件的广播对象：活跃用户成员 + 显式追加（如被移除者本人）。

        事件发布方一次性算好接收者，realtime 回调只做投递、不再查库。
        """
        members = await self._repo.list_members(conversation_id)
        active = [
            member.principal_id
            for member in members
            if member.left_at is None and member.principal_type == "user"
        ]
        return list(dict.fromkeys([*active, *extra]))

    @staticmethod
    def _to_out(
        conversation: Conversation,
        member: ConversationMember,
        last_message: object | None = None,
    ) -> ConversationOut:
        now = datetime.now(UTC)
        return ConversationOut(
            id=conversation.id,
            type=conversation.type,
            title=conversation.title,
            avatar_url=conversation.avatar_url,
            owner_id=conversation.owner_id,
            last_seq=conversation.last_seq,
            last_read_seq=member.last_read_seq,
            last_message_at=conversation.last_message_at,
            created_at=conversation.created_at,
            updated_at=conversation.updated_at,
            unread=max(conversation.last_seq - member.last_read_seq, 0),
            my_role=member.role,
            pinned=member.pinned_at is not None,
            muted=member.muted_until is not None and member.muted_until > now,
            announcement=(conversation.meta or {}).get("announcement"),
            last_message=(
                LastMessageOut.model_validate(last_message) if last_message is not None else None
            ),
        )
