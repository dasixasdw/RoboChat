"""root 管理员首次启动播种。

- 用户名默认 `root`，密码随机生成；
- 密码只写入服务器本地文件（默认 `/data/root-initial-password`，权限 0600），
  不写日志、不落库明文；
- 仅当 root 用户不存在时创建；已存在则跳过（不重置密码）。
"""

from __future__ import annotations

import os
import secrets
from pathlib import Path

import structlog
from sqlalchemy import select

from app.core.config import Settings
from app.core.db import get_sessionmaker
from app.core.security import hash_password
from app.modules.identity import IdentityRepository
from app.modules.users import User

logger = structlog.get_logger(__name__)


def root_password_path(settings: Settings) -> Path:
    if settings.root_password_file:
        return Path(settings.root_password_file)
    # 默认与 /data/storage 同级：容器内 /data/root-initial-password
    return Path(settings.files_storage_root).parent / "root-initial-password"


async def ensure_root_user(settings: Settings) -> None:
    if not settings.root_seed_enabled:
        return

    session_factory = get_sessionmaker()
    async with session_factory() as session:
        existing = (
            await session.execute(select(User).where(User.username == settings.root_username))
        ).scalar_one_or_none()
        if existing is not None:
            if not existing.is_superuser:
                logger.warning(
                    "root_user_exists_but_not_admin",
                    username=settings.root_username,
                    hint="该用户名已被普通用户占用，未自动提权",
                )
            return

        password = secrets.token_urlsafe(24)
        path = root_password_path(settings)
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            path.write_text(password + "\n", encoding="utf-8")
            os.chmod(path, 0o600)
        except OSError as exc:
            raise RuntimeError(f"写入 root 初始密码文件失败: {path}: {exc}") from exc

        user = User(
            username=settings.root_username,
            display_name=settings.root_username,
            status="active",
            is_superuser=True,
        )
        session.add(user)
        try:
            await session.flush()
            await IdentityRepository(session).create_credential(user.id, hash_password(password))
            await session.commit()
        except Exception:
            await session.rollback()
            path.unlink(missing_ok=True)
            raise

        logger.info(
            "root_user_created",
            username=settings.root_username,
            password_file=str(path),
        )
