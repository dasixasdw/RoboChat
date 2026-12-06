"""认证模块（对外只暴露本文件导出的名字）。"""

from app.modules.identity.models import AuthSession, Credential
from app.modules.identity.repository import IdentityRepository
from app.modules.identity.schemas import (
    AuthResponse,
    LoginRequest,
    RefreshRequest,
    RegisterRequest,
    TokenPair,
)
from app.modules.identity.service import IdentityService

__all__ = [
    "AuthResponse",
    "AuthSession",
    "Credential",
    "IdentityRepository",
    "IdentityService",
    "LoginRequest",
    "RefreshRequest",
    "RegisterRequest",
    "TokenPair",
]
