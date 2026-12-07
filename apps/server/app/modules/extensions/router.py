"""Bot 本地扩展 HTTP 接口：服务端目录查询、热重载与 MCP 探测。

- `GET  /bots/extensions/catalog`    查询服务端本地目录（plugins/skills/mcp）与内置工具目录
- `POST /bots/extensions/reload`     热重载服务端本地扩展目录（无需重启）
- `POST /bots/extensions/mcp/probe`  测试单个 MCP Server 连通性并列出发现的工具
"""

from __future__ import annotations

from fastapi import APIRouter

from app.api.deps import CurrentUserDep, SettingsDep
from app.core.config import Settings
from app.core.errors import AppError, ErrorCode, NotFoundError
from app.modules.ai.tools import get_default_tool_registry
from app.modules.extensions.loader import ExtensionCatalogSnapshot, get_extension_catalog
from app.modules.extensions.mcp_client import probe_mcp_server
from app.modules.extensions.schemas import (
    BotExtensionCatalogOut,
    BuiltinToolOut,
    McpProbeOut,
    McpProbeRequest,
)
from app.modules.users import User

router = APIRouter(tags=["bots"])


def _to_catalog_out(
    snapshot: ExtensionCatalogSnapshot,
    *,
    user: User,
    settings: Settings,
) -> BotExtensionCatalogOut:
    builtin_tools = [
        BuiltinToolOut(
            name=tool.name,
            description=tool.description,
            parameters=tool.parameters,
        )
        for tool in get_default_tool_registry().all_tools()
    ]
    can_run_user_stdio = settings.bot_mcp_stdio_enabled and (
        bool(user.is_superuser) or settings.bot_mcp_allow_user_stdio
    )
    return BotExtensionCatalogOut(
        extensions_dir=snapshot.extensions_dir,
        directory_exists=snapshot.directory_exists,
        loaded_at=snapshot.loaded_at,
        stdio_enabled=settings.bot_mcp_stdio_enabled,
        can_run_user_stdio=can_run_user_stdio,
        stdio_allowlist=list(settings.bot_mcp_stdio_allowlist),
        builtin_tools=builtin_tools,
        plugins=snapshot.plugins,
        skills=snapshot.skills,
        mcp_servers=snapshot.mcp_servers,
        warnings=snapshot.warnings,
    )


@router.get(
    "/bots/extensions/catalog",
    response_model=BotExtensionCatalogOut,
    summary="查询服务端本地扩展目录（Plugins / Skills / MCP）与内置工具",
)
async def get_extensions_catalog(
    user: CurrentUserDep,
    settings: SettingsDep,
) -> BotExtensionCatalogOut:
    snapshot = get_extension_catalog(settings)
    return _to_catalog_out(snapshot, user=user, settings=settings)


@router.post(
    "/bots/extensions/reload",
    response_model=BotExtensionCatalogOut,
    summary="热重载服务端本地扩展目录（重新扫描 skills/plugins/mcp.json）",
)
async def reload_extensions_catalog(
    user: CurrentUserDep,
    settings: SettingsDep,
) -> BotExtensionCatalogOut:
    snapshot = get_extension_catalog(settings, force_reload=True)
    return _to_catalog_out(snapshot, user=user, settings=settings)


@router.post(
    "/bots/extensions/mcp/probe",
    response_model=McpProbeOut,
    summary="探测 MCP Server 连通性并发现可用工具",
)
async def probe_mcp(
    payload: McpProbeRequest,
    user: CurrentUserDep,
    settings: SettingsDep,
) -> McpProbeOut:
    if payload.server_id:
        snapshot = get_extension_catalog(settings)
        target = snapshot.mcp_map().get(payload.server_id.strip())
        if target is None:
            raise NotFoundError(f"服务端扩展目录中未找到 MCP Server: {payload.server_id}")
        return await probe_mcp_server(
            target,
            settings,
            is_trusted_server_source=True,
            owner_is_superuser=bool(user.is_superuser),
        )
    if payload.server is not None:
        return await probe_mcp_server(
            payload.server,
            settings,
            is_trusted_server_source=False,
            owner_is_superuser=bool(user.is_superuser),
        )
    raise AppError(
        ErrorCode.VALIDATION_ERROR,
        "请提供 server_id 或 server 配置",
        status_code=422,
    )


__all__ = ["router"]
