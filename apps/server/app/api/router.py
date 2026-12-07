"""HTTP 路由聚合。

- root_router：基础设施探针（/healthz），不带版本前缀；
- api_router：业务接口（/api/v1/*），由各业务模块的 router 组合而来。
"""

from __future__ import annotations

from fastapi import APIRouter

from app.api.health import router as health_router
from app.modules.admin.router import router as admin_router
from app.modules.ai.router import router as ai_router
from app.modules.ai.router import run_router as ai_run_router
from app.modules.bots.router import router as bots_router
from app.modules.conversations.router import router as conversations_router
from app.modules.extensions.router import router as extensions_router
from app.modules.files.router import router as files_router
from app.modules.identity.router import router as identity_router
from app.modules.messages.router import router as messages_router
from app.modules.network.router import router as network_router
from app.modules.notifications.router import router as notifications_router
from app.modules.presence.router import router as presence_router
from app.modules.stickers.router import router as stickers_router
from app.modules.sync.router import router as sync_router
from app.modules.usage.router import router as usage_router
from app.modules.users.router import router as users_router

root_router = APIRouter()
root_router.include_router(health_router)

api_router = APIRouter()
api_router.include_router(admin_router)
api_router.include_router(identity_router)
api_router.include_router(users_router)
api_router.include_router(extensions_router)
api_router.include_router(bots_router)
api_router.include_router(conversations_router)
api_router.include_router(messages_router)
api_router.include_router(network_router)
api_router.include_router(sync_router)
api_router.include_router(notifications_router)
api_router.include_router(presence_router)
api_router.include_router(stickers_router)
api_router.include_router(usage_router)
api_router.include_router(files_router)
api_router.include_router(ai_run_router)
api_router.include_router(ai_router)

__all__ = ["api_router", "root_router"]
