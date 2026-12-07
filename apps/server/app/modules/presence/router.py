"""在线状态查询接口（M2-PRES-3）。

- `GET /users/{user_id}/presence`：自己或与自己有共同会话的用户可查；
- `GET /conversations/{conversation_id}/presence`：会话成员可查成员在线状态。
"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Path, Query

from app.api.deps import CurrentUserDep, SessionDep
from app.core.errors import ForbiddenError
from app.modules.conversations import ConversationService
from app.modules.presence.deps import PresenceServiceDep
from app.modules.presence.schemas import (
    PeerPresenceListOut,
    PeerPresenceOut,
    PresenceListOut,
    PresenceOut,
)
from app.modules.users import UserService

router = APIRouter(tags=["presence"])

UserId = Annotated[uuid.UUID, Path(description="目标用户 ID")]
ConversationId = Annotated[uuid.UUID, Path(description="会话 ID")]


@router.get(
    "/users/{user_id}/presence",
    response_model=PresenceOut,
    summary="查询用户在线状态（自己或有共同会话的用户）",
)
async def get_user_presence(
    user_id: UserId,
    user: CurrentUserDep,
    session: SessionDep,
    service: PresenceServiceDep,
) -> PresenceOut:
    if user_id != user.id:
        shared = await ConversationService(session).has_shared_conversation(user.id, user_id)
        if not shared:
            raise ForbiddenError("只能查询自己或有共同会话的用户的在线状态")
    record = await service.get(user_id)
    return PresenceOut.model_validate(record)


@router.get(
    "/conversations/{conversation_id}/presence",
    response_model=PresenceListOut,
    summary="查询会话成员的在线状态",
)
async def get_conversation_presence(
    conversation_id: ConversationId,
    user: CurrentUserDep,
    session: SessionDep,
    service: PresenceServiceDep,
) -> PresenceListOut:
    conversations = ConversationService(session)
    await conversations.require_member(
        user=user, conversation_id=conversation_id, action="conversation.read"
    )
    member_ids = await conversations.get_user_member_ids(conversation_id)
    records = await service.get_many(member_ids)
    return PresenceListOut(
        items=[
            PresenceOut.model_validate(records[member_id])
            for member_id in member_ids
            if member_id in records
        ]
    )


@router.get(
    "/presence/peers",
    response_model=PeerPresenceListOut,
    summary="查询与自己建立过通讯的联系人在线列表",
)
async def list_peer_presences(
    user: CurrentUserDep,
    session: SessionDep,
    service: PresenceServiceDep,
    online_only: Annotated[bool, Query(description="仅返回当前在线的联系人")] = False,
) -> PeerPresenceListOut:
    conversations = ConversationService(session)
    raw_peer_ids = await conversations.peer_user_ids(user.id)
    peer_ids = [peer_id for peer_id in raw_peer_ids if peer_id != user.id]
    if not peer_ids:
        return PeerPresenceListOut(items=[], online_count=0, total_count=0)

    direct_map = await conversations.list_direct_peer_conversations(user.id)
    profiles = await UserService(session).list_public_by_ids(peer_ids)
    records = await service.get_many([profile.id for profile in profiles])

    all_items: list[PeerPresenceOut] = []
    for profile in profiles:
        record = records.get(profile.id)
        all_items.append(
            PeerPresenceOut(
                user_id=profile.id,
                username=profile.username,
                display_name=profile.display_name,
                avatar_url=profile.avatar_url,
                online=bool(record.online) if record is not None else False,
                last_seen_at=record.last_seen_at if record is not None else None,
                direct_conversation_id=direct_map.get(profile.id),
            )
        )

    # 在线优先，其次按最近在线时间倒序，最后按昵称/用户名排序
    all_items.sort(
        key=lambda item: (
            0 if item.online else 1,
            -(item.last_seen_at.timestamp()) if item.last_seen_at is not None else 0.0,
            item.display_name.lower(),
            item.username.lower(),
        )
    )
    online_count = sum(1 for item in all_items if item.online)
    total_count = len(all_items)
    visible = [item for item in all_items if item.online] if online_only else all_items
    return PeerPresenceListOut(
        items=visible,
        online_count=online_count,
        total_count=total_count,
    )


__all__ = ["router"]
