"""认证域业务用例：注册、登录、刷新令牌、登出。"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import ConflictError, ForbiddenError, UnauthorizedError
from app.core.security import (
    create_access_token,
    generate_refresh_token,
    hash_password,
    hash_refresh_token,
    password_needs_rehash,
    refresh_token_expiry,
    verify_password,
)
from app.modules.audit import AuditService
from app.modules.identity.models import AuthSession
from app.modules.identity.repository import IdentityRepository
from app.modules.identity.schemas import (
    AuthResponse,
    LoginRequest,
    RegisterRequest,
    TokenPair,
)
from app.modules.users import UserOut, UserService


class IdentityService:
    def __init__(self, session: AsyncSession, settings: Settings) -> None:
        self._session = session
        self._settings = settings
        self._repo = IdentityRepository(session)
        self._users = UserService(session)

    # ------------------------------------------------------------------ public
    async def register(self, payload: RegisterRequest) -> AuthResponse:
        if await self._users.find_by_username(payload.username) is not None:
            raise ConflictError("用户名已被占用")
        try:
            user = await self._users.create_user(
                username=payload.username,
                display_name=payload.display_name,
            )
            password_hash = await asyncio.to_thread(hash_password, payload.password)
            await self._repo.create_credential(user.id, password_hash)
            tokens, _session_id = await self._start_session(user.id)
            await self._session.refresh(user)
            await self._session.commit()
            user_out = UserOut.model_validate(user)
        except IntegrityError as exc:
            await self._session.rollback()
            raise ConflictError("用户名已被占用") from exc
        await AuditService(self._session).record(
            action="auth.register", actor_id=user_out.id, target_type="user", target_id=user_out.id
        )
        return AuthResponse(user=user_out, tokens=tokens)

    async def login(self, payload: LoginRequest) -> AuthResponse:
        user = await self._users.find_by_username(payload.username)
        if user is None:
            raise UnauthorizedError("用户名或密码错误")
        credential = await self._repo.get_credential(user.id)
        if credential is None or not await asyncio.to_thread(
            verify_password, payload.password, credential.password_hash
        ):
            raise UnauthorizedError("用户名或密码错误")
        if user.status != "active":
            raise ForbiddenError("账号已被禁用，请联系管理员")
        if password_needs_rehash(credential.password_hash):
            new_hash = await asyncio.to_thread(hash_password, payload.password)
            await self._repo.update_password_hash(user.id, new_hash)
        tokens, new_session_id = await self._start_session(user.id)
        await self._session.refresh(user)
        await self._session.commit()
        user_out = UserOut.model_validate(user)
        if self._settings.single_device_login:
            from app.modules.realtime import get_connection_manager

            await get_connection_manager().disconnect_user(
                user_out.id, exclude_session_id=new_session_id
            )
        await AuditService(self._session).record(
            action="auth.login", actor_id=user_out.id, target_type="user", target_id=user_out.id
        )
        return AuthResponse(user=user_out, tokens=tokens)

    async def refresh(self, refresh_token: str) -> TokenPair:
        token_hash = hash_refresh_token(refresh_token)
        session = await self._repo.get_active_session_by_refresh_hash(token_hash)
        if session is None:
            raise UnauthorizedError("刷新令牌无效或已过期，请重新登录")
        user = await self._users.find_by_id(session.user_id)
        if user is None or user.status != "active":
            raise UnauthorizedError("账号不可用")
        new_refresh_token = generate_refresh_token()
        rotated = await self._repo.rotate_refresh_token_atomic(
            session_id=session.id,
            old_hash=token_hash,
            new_hash=hash_refresh_token(new_refresh_token),
        )
        if not rotated:
            await self._session.rollback()
            raise UnauthorizedError("刷新令牌已被使用或失效，请重新登录")
        access_token, expires_in = create_access_token(
            self._settings,
            user_id=session.user_id,
            session_id=session.id,
        )
        await self._session.commit()
        return TokenPair(
            access_token=access_token,
            refresh_token=new_refresh_token,
            expires_in=expires_in,
        )

    async def logout(self, session_id: uuid.UUID) -> None:
        session = await self._repo.get_session(session_id)
        if session is not None and session.revoked_at is None:
            await self._repo.revoke_session(session)
            await self._session.commit()
        from app.modules.realtime import get_connection_manager

        await get_connection_manager().disconnect_session(session_id)

    async def ensure_active_session(self, session_id: uuid.UUID) -> AuthSession:
        """校验登录会话仍然有效（access token 之外的第二道校验，支持踢下线/登出）。"""
        session = await self._repo.get_session(session_id)
        now = datetime.now(UTC)
        if session is None or session.revoked_at is not None or session.expires_at <= now:
            raise UnauthorizedError("登录会话已失效，请重新登录")
        return session

    # ----------------------------------------------------------------- private
    async def _start_session(self, user_id: uuid.UUID) -> tuple[TokenPair, uuid.UUID]:
        if self._settings.single_device_login:
            await self._repo.revoke_active_sessions(user_id)
        refresh_token = generate_refresh_token()
        session = await self._repo.create_session(
            user_id=user_id,
            refresh_token_hash=hash_refresh_token(refresh_token),
            expires_at=refresh_token_expiry(self._settings),
        )
        access_token, expires_in = create_access_token(
            self._settings,
            user_id=user_id,
            session_id=session.id,
        )
        return (
            TokenPair(
                access_token=access_token,
                refresh_token=refresh_token,
                expires_in=expires_in,
            ),
            session.id,
        )
