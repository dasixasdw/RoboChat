"""用户资料 HTTP 接口（含 E2EE 公钥分发）。"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUserDep
from app.core.db import get_session
from app.modules.users.schemas import (
    PublicKeyOut,
    UpdateProfileRequest,
    UpdatePublicKeyRequest,
    UserBatchRequest,
    UserOut,
    UserPublic,
)
from app.modules.users.service import UserService

router = APIRouter(tags=["users"])

SessionDep = Annotated[AsyncSession, Depends(get_session)]


def get_user_service(session: SessionDep) -> UserService:
    return UserService(session)


UserServiceDep = Annotated[UserService, Depends(get_user_service)]


@router.get("/me", response_model=UserOut, summary="当前登录用户")
async def get_me(user: CurrentUserDep) -> UserOut:
    return UserOut.model_validate(user)


@router.patch("/me", response_model=UserOut, summary="更新当前用户资料")
async def update_me(
    payload: UpdateProfileRequest,
    user: CurrentUserDep,
    service: UserServiceDep,
) -> UserOut:
    return await service.update_profile(user, payload)


@router.put(
    "/me/public-key",
    response_model=PublicKeyOut,
    summary="上报当前设备公钥（私钥永不提交）",
)
async def update_public_key(
    payload: UpdatePublicKeyRequest,
    user: CurrentUserDep,
    service: UserServiceDep,
) -> PublicKeyOut:
    return await service.set_public_key(
        user, public_key=payload.public_key, algorithm=payload.algorithm
    )


@router.get(
    "/users/search",
    response_model=list[UserPublic],
    summary="按用户名或昵称搜索用户（新建会话 / 联系人）",
)
async def search_users(
    user: CurrentUserDep,
    service: UserServiceDep,
    q: Annotated[str, Query(min_length=1, max_length=64, description="用户名或昵称关键字")],
    limit: Annotated[int, Query(ge=1, le=50, description="返回数量上限")] = 20,
) -> list[UserPublic]:
    return await service.search_public(query=q, limit=limit, exclude_id=user.id)


@router.post(
    "/users/batch",
    response_model=list[UserPublic],
    summary="批量获取用户公开资料（会话成员 / 消息发送者展示）",
)
async def batch_users(
    payload: UserBatchRequest,
    _: CurrentUserDep,
    service: UserServiceDep,
) -> list[UserPublic]:
    return await service.list_public_by_ids(payload.user_ids)


@router.get(
    "/users/{user_id}",
    response_model=UserPublic,
    summary="获取用户公开资料",
)
async def get_user(
    user_id: Annotated[uuid.UUID, Path(description="目标用户 ID")],
    _: CurrentUserDep,
    service: UserServiceDep,
) -> UserPublic:
    return await service.get_public(user_id)


@router.get(
    "/users/{user_id}/public-key",
    response_model=PublicKeyOut,
    summary="查询某用户公钥（发给对方前需要）",
)
async def get_public_key(
    user_id: Annotated[uuid.UUID, Path(description="目标用户 ID")],
    _: CurrentUserDep,
    service: UserServiceDep,
) -> PublicKeyOut:
    return await service.get_public_key(user_id)
