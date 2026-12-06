"""独立 AI Worker 入口。

用法：
    python -m app.ai_worker

该进程从 `ai_runs` 表认领 queued run，并在运行期间使用 AES-GCM 加密的 context/SK。
关闭 API 进程内的 `AI_WORKER_ENABLED` 后，可由该入口独立消费。
"""

from __future__ import annotations

import asyncio
import contextlib

import app.models  # noqa: F401 - 确保所有 ORM 表注册到 Base.metadata
from app.core.config import get_settings
from app.core.db import dispose_engine, init_engine
from app.core.logging import configure_logging
from app.core.principals import get_principal_registry
from app.core.redis import close_redis, init_redis
from app.core.tasking import InlineTaskQueue
from app.modules.ai.bot_crypto import reset_bot_crypto, set_bot_crypto
from app.modules.ai.bridge import AIRedisEventPublisher
from app.modules.ai.worker import AIRunWorker
from app.modules.bots import BotCryptoAdapter
from app.modules.bots.principal import BotPrincipalProvider
from app.modules.users.principal import UserPrincipalProvider


async def run_worker() -> None:
    settings = get_settings()
    configure_logging(settings)
    await init_engine(settings)
    redis = await init_redis(settings)
    registry = get_principal_registry()
    registry.register(UserPrincipalProvider())
    registry.register(BotPrincipalProvider())
    set_bot_crypto(BotCryptoAdapter(settings))
    queue = InlineTaskQueue()
    await queue.start()
    worker = AIRunWorker(
        settings,
        queue,
        event_relay=AIRedisEventPublisher(redis) if redis is not None else None,
    )
    await worker.start()
    try:
        await asyncio.Event().wait()
    finally:
        await worker.stop()
        await queue.stop()
        reset_bot_crypto()
        await close_redis()
        await dispose_engine()


def main() -> None:
    with contextlib.suppress(KeyboardInterrupt):
        asyncio.run(run_worker())


if __name__ == "__main__":
    main()
