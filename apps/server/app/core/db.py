"""数据库基础设施：异步引擎、会话、ORM 基类。

- SQLAlchemy 2.0 async（PG 生产，SQLite 用于测试：模型统一使用可跨方言的类型）；
- `JSONType` 在 PG 上落 JSONB，在 SQLite 上落 JSON，保证测试可跑；
- 引擎生命周期由 FastAPI lifespan 管理，见 app.main。
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from typing import Any

import structlog
from sqlalchemy import JSON, DateTime, MetaData, event, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.engine import Dialect
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy.pool import NullPool, StaticPool
from sqlalchemy.types import TypeDecorator

from app.core.config import Settings

logger = structlog.get_logger(__name__)


class UTCDateTime(TypeDecorator[datetime]):
    """时区感知的时间列。

    PG 的 timestamptz 原生返回 aware datetime；SQLite 只存 naive 文本，
    为了测试与生产行为一致，绑定/读取时统一按 UTC 处理。
    """

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect: Dialect) -> datetime | None:
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        value = value.astimezone(UTC)
        if dialect.name == "sqlite":
            return value.replace(tzinfo=None)
        return value

    def process_result_value(self, value: datetime | None, dialect: Dialect) -> datetime | None:
        if value is None:
            return None
        if value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value.astimezone(UTC)


#: 跨方言 JSON 类型：PG 使用 JSONB（可索引、高效），测试用 SQLite 退化为 JSON。
JSONType = JSON().with_variant(JSONB(), "postgresql")

#: 统一约束命名约定，便于迁移与数据库审查（手写迁移中需使用相同名字）。
NAMING_CONVENTION: dict[str, str] = {
    "ix": "ix_%(table_name)s_%(column_0_name)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    """所有 ORM 模型的基类。"""

    metadata = MetaData(naming_convention=NAMING_CONVENTION)


class TimestampMixin:
    """通用时间戳列（服务端时间为准）。"""

    created_at = DateTime(timezone=True)
    updated_at = DateTime(timezone=True)


_engine: AsyncEngine | None = None
_sessionmaker: async_sessionmaker[AsyncSession] | None = None


def _create_engine(settings: Settings) -> AsyncEngine:
    url = settings.database_url
    kwargs: dict[str, Any] = {"echo": settings.database_echo, "future": True}
    is_sqlite = url.startswith("sqlite")
    is_sqlite_memory = is_sqlite and (":memory:" in url or url.rstrip("/") == "sqlite+aiosqlite:")
    if is_sqlite:
        kwargs["connect_args"] = {"check_same_thread": False}
        # 仅内存库使用 StaticPool；文件型 SQLite 用 NullPool 防并发事务冲突
        kwargs["poolclass"] = StaticPool if is_sqlite_memory else NullPool
    else:
        kwargs["pool_pre_ping"] = True
        kwargs["pool_size"] = settings.database_pool_size
        kwargs["max_overflow"] = settings.database_max_overflow
    engine = create_async_engine(url, **kwargs)
    if is_sqlite:

        @event.listens_for(engine.sync_engine, "connect")
        def _configure_sqlite(dbapi_connection: Any, _connection_record: Any) -> None:
            cursor = dbapi_connection.cursor()
            try:
                cursor.execute("PRAGMA foreign_keys=ON")
                if not is_sqlite_memory:
                    cursor.execute("PRAGMA journal_mode=WAL")
                    cursor.execute("PRAGMA busy_timeout=5000")
            finally:
                cursor.close()

    return engine


async def init_engine(settings: Settings) -> AsyncEngine:
    """初始化全局引擎（幂等：重复调用会先释放旧引擎）。"""
    global _engine, _sessionmaker
    await dispose_engine()
    _engine = _create_engine(settings)
    _sessionmaker = async_sessionmaker(_engine, expire_on_commit=False, autoflush=False)
    logger.info("database_engine_initialized", driver=_engine.dialect.name)
    return _engine


async def dispose_engine() -> None:
    global _engine, _sessionmaker
    if _engine is not None:
        await _engine.dispose()
    _engine = None
    _sessionmaker = None


def get_engine() -> AsyncEngine:
    if _engine is None:
        msg = "数据库引擎尚未初始化（应在应用 lifespan 中调用 init_engine）"
        raise RuntimeError(msg)
    return _engine


def get_sessionmaker() -> async_sessionmaker[AsyncSession]:
    if _sessionmaker is None:
        msg = "数据库会话工厂尚未初始化（应在应用 lifespan 中调用 init_engine）"
        raise RuntimeError(msg)
    return _sessionmaker


async def get_session() -> AsyncIterator[AsyncSession]:
    """FastAPI 依赖：每个请求一个会话，异常自动回滚。"""
    session_factory = get_sessionmaker()
    async with session_factory() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise


@asynccontextmanager
async def session_scope() -> AsyncIterator[AsyncSession]:
    """非请求场景（worker/脚本）的事务作用域。"""
    session_factory = get_sessionmaker()
    async with session_factory() as session, session.begin():
        yield session


async def check_database() -> bool:
    """就绪探针：执行 SELECT 1。"""
    try:
        engine = get_engine()
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        return True
    except Exception as exc:
        logger.warning("database_check_failed", error=str(exc))
        return False
