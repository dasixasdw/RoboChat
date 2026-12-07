"""应用工厂。

启动顺序（lifespan）：
1. 数据库引擎 → 2. Redis（失败降级）→ 3. Principal provider 注册 → 4. 任务队列；
关闭时逆序释放，保证连接不泄漏。
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from datetime import UTC, datetime
from pathlib import Path

import structlog
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import models as _models  # noqa: F401  确保所有 ORM 模型注册到 Base.metadata
from app.api.router import api_router, root_router
from app.api.ws import router as ws_router
from app.core.config import Settings, get_settings
from app.core.db import Base, dispose_engine, get_engine, get_sessionmaker, init_engine
from app.core.errors import install_exception_handlers
from app.core.events import get_event_bus, reset_event_bus
from app.core.logging import RequestContextMiddleware, configure_logging
from app.core.principals import get_principal_registry, reset_principal_registry
from app.core.ratelimit import BodySizeLimitMiddleware, RateLimitMiddleware
from app.core.redis import close_redis, init_redis
from app.core.storage import LocalDiskStorage, prepare_storage_root
from app.core.tasking import InlineTaskQueue
from app.modules.admin.root_seed import ensure_root_user
from app.modules.ai.bot_crypto import set_bot_crypto
from app.modules.ai.bridge import AIRedisEventBridge
from app.modules.ai.worker import AIRunWorker
from app.modules.audit import register_audit_handlers, unregister_audit_handlers
from app.modules.bots import (
    BotCryptoAdapter,
    register_trigger_handlers,
    unregister_trigger_handlers,
)
from app.modules.bots.principal import BotPrincipalProvider
from app.modules.extensions import reset_extension_catalog
from app.modules.files import FileService
from app.modules.presence import reset_presence_service
from app.modules.realtime import register_event_handlers, unregister_event_handlers
from app.modules.realtime.manager import get_connection_manager
from app.modules.realtime.tcp import start_tcp_server
from app.modules.users.principal import UserPrincipalProvider

logger = structlog.get_logger(__name__)


async def _files_cleanup_loop(settings: Settings) -> None:
    """过期文件清理：启动即跑一轮，之后按周期执行（M3-FILES-5）。

    默认关闭（`FILES_CLEANUP_INTERVAL_SECONDS=0`）；生产由 compose 显式开启。
    """
    storage = await asyncio.to_thread(
        lambda: LocalDiskStorage(Path(settings.files_storage_root).resolve())
    )
    while True:
        try:
            async with get_sessionmaker()() as session:
                cleaned = await FileService(session, settings, storage).cleanup_expired(
                    limit=settings.files_cleanup_batch_size
                )
            if cleaned:
                logger.info("files_cleanup_done", cleaned=cleaned)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("files_cleanup_failed")
        await asyncio.sleep(settings.files_cleanup_interval_seconds)


def create_app(settings: Settings | None = None) -> FastAPI:
    """创建 FastAPI 应用（测试中可传入独立 Settings）。"""
    app_settings = settings or get_settings()
    configure_logging(app_settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        await init_engine(app_settings)
        if app_settings.auto_create_tables:
            # 仅开发便捷路径（SQLite 零依赖体验）；生产用 Alembic，见 docs/data-model.md §6
            engine = get_engine()
            async with engine.begin() as connection:
                await connection.run_sync(Base.metadata.create_all)
            logger.warning(
                "auto_create_tables_enabled",
                hint="仅限开发环境；生产请使用 Alembic 迁移",
            )
        try:
            await ensure_root_user(app_settings)
        except Exception as exc:  # 数据库尚未迁移等场景不应阻塞服务启动
            logger.exception("root_seed_failed", error=str(exc))

        redis = await init_redis(app_settings)

        # 文件密文存储自检：Linux 部署的挂载卷权限问题在启动阶段暴露，而不是首个上传 500
        try:
            storage_root = await asyncio.to_thread(
                prepare_storage_root, Path(app_settings.files_storage_root)
            )
        except RuntimeError as exc:
            logger.error("files_storage_unavailable", error=str(exc))
            raise
        logger.info("files_storage_ready", root=str(storage_root))

        cleanup_task: asyncio.Task[None] | None = None
        if app_settings.files_cleanup_interval_seconds > 0:
            cleanup_task = asyncio.create_task(_files_cleanup_loop(app_settings))
            app.state.files_cleanup_task = cleanup_task

        reset_principal_registry()
        get_principal_registry().register(UserPrincipalProvider())
        get_principal_registry().register(BotPrincipalProvider())

        # Bot 密钥托管自检：未配置主密钥时仅告警，创建/解密私钥在使用时安全失败。
        if app_settings.bot_master_key is None:
            logger.warning(
                "bot_master_key_unset",
                hint="未配置 BOT_MASTER_KEY；Bot 密钥托管/解密将安全失败",
            )
        # Bot 加密适配器：Worker 用它解密上下文 / 服务端定稿（缺密钥时安全降级）。
        set_bot_crypto(BotCryptoAdapter(app_settings))

        # 实时推送：订阅 messages 的领域事件（message.created / message.read）。
        # 先清空再注册，保证同一进程内多次 create_app（测试）不会重复订阅。
        reset_event_bus()
        reset_presence_service()
        reset_extension_catalog()
        register_event_handlers()
        register_audit_handlers()
        # Bot 触发：订阅 message.created，创建统一 ai_runs 运行记录（Worker 轮询拾取）。
        register_trigger_handlers(app_settings)

        task_queue = InlineTaskQueue()
        await task_queue.start()
        app.state.task_queue = task_queue
        ai_worker: AIRunWorker | None = None
        if app_settings.ai_worker_enabled:
            ai_worker = AIRunWorker(app_settings, task_queue)
            await ai_worker.start()
        app.state.ai_worker = ai_worker
        ai_event_bridge = AIRedisEventBridge(redis, get_event_bus()) if redis is not None else None
        if ai_event_bridge is not None:
            await ai_event_bridge.start()
        app.state.ai_event_bridge = ai_event_bridge
        get_connection_manager().configure(
            max_connections_per_user=app_settings.ws_max_connections_per_user
        )
        app.state.connection_manager = get_connection_manager()

        tcp_server: asyncio.Server | None = None
        if app_settings.tcp_enabled:
            try:
                tcp_server = await start_tcp_server(app_settings)
                app.state.tcp_server = tcp_server
            except OSError as exc:
                logger.error("tcp_server_start_failed", error=str(exc))
        app.state.event_bus = get_event_bus()
        app.state.started_at = datetime.now(UTC)

        logger.info(
            "app_started",
            environment=app_settings.environment,
            version=app_settings.app_version,
        )
        try:
            yield
        finally:
            unregister_event_handlers()
            unregister_audit_handlers()
            unregister_trigger_handlers()
            if ai_worker is not None:
                await ai_worker.stop()
            if ai_event_bridge is not None:
                await ai_event_bridge.stop()
            if tcp_server is not None:
                tcp_server.close()
                await tcp_server.wait_closed()
            if cleanup_task is not None:
                cleanup_task.cancel()
                with suppress(asyncio.CancelledError):
                    await cleanup_task
            await task_queue.stop()
            await close_redis()
            await dispose_engine()
            logger.info("app_stopped")

    app = FastAPI(
        title=f"{app_settings.app_name} API",
        version=app_settings.app_version,
        description="RoboChat 服务端：IM 底座 + Bot/AI 扩展",
        debug=app_settings.debug,
        docs_url=f"{app_settings.api_prefix}/docs",
        redoc_url=None,
        openapi_url=f"{app_settings.api_prefix}/openapi.json",
        lifespan=lifespan,
    )
    app.state.settings = app_settings
    # 让依赖注入的 `get_settings()` 与 `app.state.settings` 指向同一份配置。
    # 否则 `create_app(自定义 Settings)` 时会出现两套配置源：REST 走 Depends(get_settings)
    # （进程级单例），WS 走 app.state.settings —— JWT 密钥不一致会让签发的令牌互相不认。
    app.dependency_overrides[get_settings] = lambda: app_settings

    # Starlette 逆序包裹：实际执行顺序为 CORS -> RequestContext -> BodySizeLimit -> RateLimit
    app.add_middleware(RateLimitMiddleware, settings=app_settings)
    app.add_middleware(BodySizeLimitMiddleware, settings=app_settings)
    app.add_middleware(RequestContextMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=app_settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=[
            "X-Request-ID",
            "X-Robochat-File-Sha256",
            "X-Robochat-File-Name",
            "Content-Disposition",
            "Content-Length",
        ],
    )
    install_exception_handlers(app)

    app.include_router(root_router)
    app.include_router(api_router, prefix=app_settings.api_prefix)
    app.include_router(ws_router)

    return app


def get_app() -> FastAPI:
    """uvicorn 入口：`uvicorn app.main:app`；测试/脚本可用 create_app 覆盖配置。"""
    return create_app()


app = create_app()


__all__: list[str] = ["app", "create_app", "get_app"]
