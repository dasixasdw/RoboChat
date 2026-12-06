"""root 管理员接口：全体在线状态与 Bot 管理。"""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import func, or_, select

from app.api.deps import AdminUserDep, SessionDep, SettingsDep
from app.modules.bots import BotListOut, BotService
from app.modules.presence import PresenceServiceDep
from app.modules.users import User, UserOut

router = APIRouter(prefix="/admin", tags=["admin"])


class AdminPresenceItem(BaseModel):
    user: UserOut
    online: bool
    last_seen_at: datetime | None = None


class AdminPresenceOut(BaseModel):
    items: list[AdminPresenceItem]
    total: int


class AdminUserItem(BaseModel):
    user: UserOut
    online: bool
    last_seen_at: datetime | None = None


class AdminUserListOut(BaseModel):
    items: list[AdminUserItem]
    total: int
    limit: int
    offset: int


@router.get("/presence", response_model=AdminPresenceOut, summary="全体在线用户（root）")
async def admin_presence(
    _: AdminUserDep,
    session: SessionDep,
    presence: PresenceServiceDep,
) -> AdminPresenceOut:
    ids = await presence.online_user_ids()
    if not ids:
        return AdminPresenceOut(items=[], total=0)
    records = await presence.get_many(ids)
    users = list((await session.execute(select(User).where(User.id.in_(ids)))).scalars())
    items = [
        AdminPresenceItem(
            user=UserOut.model_validate(user),
            online=records[user.id].online,
            last_seen_at=records[user.id].last_seen_at,
        )
        for user in users
    ]
    return AdminPresenceOut(items=items, total=len(items))


@router.get("/users", response_model=AdminUserListOut, summary="全部用户/搜索/在线筛选（root）")
async def admin_users(
    _: AdminUserDep,
    session: SessionDep,
    presence: PresenceServiceDep,
    q: str | None = Query(default=None, max_length=64, description="用户名/昵称模糊搜索"),
    online: bool | None = Query(default=None, description="true=仅在线，false=仅离线"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> AdminUserListOut:
    statement = select(User)
    keyword = (q or "").strip()
    if keyword:
        pattern = f"%{keyword}%"
        statement = statement.where(
            or_(User.username.ilike(pattern), User.display_name.ilike(pattern))
        )
    if online is not None:
        online_ids = await presence.online_user_ids()
        if online:
            statement = statement.where(
                User.id.in_(online_ids) if online_ids else User.id.in_([])
            )
        elif online_ids:
            statement = statement.where(User.id.notin_(online_ids))

    total = int(
        (await session.execute(select(func.count()).select_from(statement.subquery()))).scalar_one()
    )
    users = list(
        (
            await session.execute(
                statement.order_by(User.created_at.desc()).limit(limit).offset(offset)
            )
        ).scalars()
    )
    records = await presence.get_many([user.id for user in users])
    items = [
        AdminUserItem(
            user=UserOut.model_validate(user),
            online=records[user.id].online,
            last_seen_at=records[user.id].last_seen_at,
        )
        for user in users
    ]
    return AdminUserListOut(items=items, total=total, limit=limit, offset=offset)


@router.get("/bots", response_model=BotListOut, summary="全部 Bot（root）")
async def admin_bots(
    user: AdminUserDep,
    session: SessionDep,
    settings: SettingsDep,
) -> BotListOut:
    return await BotService(session, settings).list_bots(user)
