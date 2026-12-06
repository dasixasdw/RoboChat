"""root 管理员接口：全体在线状态与 Bot 管理。"""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import select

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


@router.get("/bots", response_model=BotListOut, summary="全部 Bot（root）")
async def admin_bots(
    user: AdminUserDep,
    session: SessionDep,
    settings: SettingsDep,
) -> BotListOut:
    return await BotService(session, settings).list_bots(user)
