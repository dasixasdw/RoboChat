"""认证域数据访问层。"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.identity.models import AuthSession, Credential


class IdentityRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    # ------------------------- credentials -------------------------
    async def get_credential(self, user_id: uuid.UUID) -> Credential | None:
        return await self._session.get(Credential, user_id)

    async def create_credential(self, user_id: uuid.UUID, password_hash: str) -> Credential:
        credential = Credential(user_id=user_id, password_hash=password_hash)
        self._session.add(credential)
        await self._session.flush()
        return credential

    async def update_password_hash(self, user_id: uuid.UUID, password_hash: str) -> None:
        await self._session.execute(
            update(Credential)
            .where(Credential.user_id == user_id)
            .values(password_hash=password_hash)
        )

    # ------------------------- sessions -------------------------
    async def create_session(
        self,
        *,
        user_id: uuid.UUID,
        refresh_token_hash: str,
        expires_at: datetime,
        platform: str | None = None,
        device_name: str | None = None,
        user_agent: str | None = None,
    ) -> AuthSession:
        session = AuthSession(
            user_id=user_id,
            refresh_token_hash=refresh_token_hash,
            expires_at=expires_at,
            platform=platform,
            device_name=device_name,
            user_agent=user_agent,
        )
        self._session.add(session)
        await self._session.flush()
        return session

    async def get_session(self, session_id: uuid.UUID) -> AuthSession | None:
        return await self._session.get(AuthSession, session_id)

    async def get_active_session_by_refresh_hash(self, token_hash: str) -> AuthSession | None:
        now = datetime.now(UTC)
        result = await self._session.execute(
            select(AuthSession).where(
                AuthSession.refresh_token_hash == token_hash,
                AuthSession.revoked_at.is_(None),
                AuthSession.expires_at > now,
            )
        )
        return result.scalar_one_or_none()

    async def rotate_refresh_token(self, session: AuthSession, new_hash: str) -> None:
        session.refresh_token_hash = new_hash
        session.last_seen_at = datetime.now(UTC)

    async def rotate_refresh_token_atomic(
        self,
        *,
        session_id: uuid.UUID,
        old_hash: str,
        new_hash: str,
    ) -> bool:
        """原子 CAS 轮换 refresh token，防止并发刷新复用同一旧令牌。"""
        now = datetime.now(UTC)
        result = await self._session.execute(
            update(AuthSession)
            .where(
                AuthSession.id == session_id,
                AuthSession.refresh_token_hash == old_hash,
                AuthSession.revoked_at.is_(None),
                AuthSession.expires_at > now,
            )
            .values(refresh_token_hash=new_hash, last_seen_at=now)
            .execution_options(synchronize_session=False)
        )
        return int(getattr(result, "rowcount", 0) or 0) == 1

    async def revoke_session(self, session: AuthSession) -> None:
        session.revoked_at = datetime.now(UTC)

    async def revoke_active_sessions(self, user_id: uuid.UUID) -> int:
        """撤销该用户所有活跃会话（单端登录 / 改密后踢下线）。"""
        now = datetime.now(UTC)
        result = await self._session.execute(
            update(AuthSession)
            .where(
                AuthSession.user_id == user_id,
                AuthSession.revoked_at.is_(None),
                AuthSession.expires_at > now,
            )
            .values(revoked_at=now)
            .execution_options(synchronize_session=False)
        )
        return int(getattr(result, "rowcount", 0) or 0)
