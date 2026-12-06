"""用户资料业务用例。"""

from __future__ import annotations

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError, ValidationError
from app.modules.users.models import User
from app.modules.users.repository import UserRepository
from app.modules.users.schemas import (
    PublicKeyOut,
    UpdateProfileRequest,
    UserOut,
    UserPublic,
)


class UserService:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session
        self._repo = UserRepository(session)

    async def get_by_id(self, user_id: uuid.UUID) -> User:
        user = await self._repo.get_by_id(user_id)
        if user is None:
            raise NotFoundError("用户不存在")
        return user

    async def find_by_id(self, user_id: uuid.UUID) -> User | None:
        return await self._repo.get_by_id(user_id)

    async def find_by_username(self, username: str) -> User | None:
        return await self._repo.get_by_username(username)

    async def create_user(self, *, username: str, display_name: str | None = None) -> User:
        return await self._repo.create(
            username=username,
            display_name=display_name or username,
        )

    async def get_public(self, user_id: uuid.UUID) -> UserPublic:
        user = await self.get_by_id(user_id)
        return UserPublic.model_validate(user)

    async def search_public(
        self, *, query: str, limit: int, exclude_id: uuid.UUID | None = None
    ) -> list[UserPublic]:
        """按用户名搜索公开资料（排除自己；不返回密码/公钥等敏感字段）。"""
        users = await self._repo.search_by_username(
            query.strip(), limit=limit, exclude_id=exclude_id
        )
        return [UserPublic.model_validate(user) for user in users]

    async def list_public_by_ids(self, user_ids: list[uuid.UUID]) -> list[UserPublic]:
        """批量取公开资料，按请求顺序返回（缺失的 ID 会被忽略）。"""
        users = await self._repo.list_by_ids(user_ids)
        by_id = {user.id: user for user in users}
        return [
            UserPublic.model_validate(by_id[user_id]) for user_id in user_ids if user_id in by_id
        ]

    async def update_profile(self, user: User, payload: UpdateProfileRequest) -> UserOut:
        """更新当前用户资料（仅更新显式提交的字段；avatar_url/bio 可置空）。"""
        data = payload.model_dump(exclude_unset=True)
        if not data:
            return UserOut.model_validate(user)
        if "display_name" in data and data["display_name"] is None:
            raise ValidationError("display_name 不能为空")
        for field, value in data.items():
            setattr(user, field, value)
        await self._session.commit()
        await self._session.refresh(user)
        return UserOut.model_validate(user)

    async def set_public_key(self, user: User, *, public_key: str, algorithm: str) -> PublicKeyOut:
        """保存设备公钥（覆盖式；同一用户换设备即换钥）。"""
        updated = await self._repo.set_public_key(user, public_key=public_key, algorithm=algorithm)
        return PublicKeyOut(user_id=updated.id, public_key=public_key, algorithm=algorithm)

    async def get_public_key(self, user_id: uuid.UUID) -> PublicKeyOut:
        """取某个用户的公钥（客户端加密前需要）。"""
        user = await self.get_by_id(user_id)
        if not user.public_key or not user.key_algorithm:
            raise NotFoundError("该用户尚未上报公钥")
        return PublicKeyOut(
            user_id=user.id, public_key=user.public_key, algorithm=user.key_algorithm
        )

    @staticmethod
    def to_out(user: User) -> UserOut:
        return UserOut.model_validate(user)
