"""HTTP 鉴权依赖（边缘层）：从 Bearer token 解析当前用户与登录会话。

放在 api/ 而不是 core/，避免基础设施层反向依赖业务模块。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.db import get_session
from app.core.errors import ForbiddenError, UnauthorizedError
from app.core.security import AccessTokenClaims, TokenError, TokenExpiredError, decode_access_token
from app.modules.identity import IdentityService
from app.modules.users import User, UserService

_bearer_scheme = HTTPBearer(auto_error=False, description="Bearer <access_token>")


@dataclass(frozen=True, slots=True)
class AuthContext:
    """一次已认证请求的上下文。"""

    user: User
    claims: AccessTokenClaims


CredentialsDep = Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)]
SessionDep = Annotated[AsyncSession, Depends(get_session)]
SettingsDep = Annotated[Settings, Depends(get_settings)]


async def _authenticate(
    credentials: HTTPAuthorizationCredentials | None,
    session: AsyncSession,
    settings: Settings,
) -> AuthContext:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise UnauthorizedError("缺少访问令牌")
    try:
        claims = decode_access_token(settings, credentials.credentials)
    except TokenExpiredError as exc:
        raise UnauthorizedError("访问令牌已过期", token_expired=True) from exc
    except TokenError as exc:
        raise UnauthorizedError("访问令牌无效") from exc

    # 第二道校验：登录会话可能已被登出/被新登录踢下线
    await IdentityService(session, settings).ensure_active_session(claims.session_id)

    user = await UserService(session).find_by_id(claims.user_id)
    if user is None or user.status != "active":
        raise UnauthorizedError("用户不存在或已被禁用")
    return AuthContext(user=user, claims=claims)


async def get_auth_context(
    credentials: CredentialsDep,
    session: SessionDep,
    settings: SettingsDep,
) -> AuthContext:
    return await _authenticate(credentials, session, settings)


AuthContextDep = Annotated[AuthContext, Depends(get_auth_context)]


async def get_current_user(auth: AuthContextDep) -> User:
    return auth.user


CurrentUserDep = Annotated[User, Depends(get_current_user)]


async def require_superuser(user: CurrentUserDep) -> User:
    """仅 root 管理员可访问的接口依赖。"""
    if not user.is_superuser:
        raise ForbiddenError("需要管理员权限")
    return user


AdminUserDep = Annotated[User, Depends(require_superuser)]


async def get_optional_user(
    credentials: CredentialsDep,
    session: SessionDep,
    settings: SettingsDep,
) -> User | None:
    """可选登录：匿名请求返回 None；带了无效令牌仍然 401（fail-closed）。

    用于「分享链接可直接下载」的文件接口：有令牌时按令牌鉴权，无令牌时走分享令牌。
    """
    if credentials is None:
        return None
    return (await _authenticate(credentials, session, settings)).user


OptionalUserDep = Annotated[User | None, Depends(get_optional_user)]
