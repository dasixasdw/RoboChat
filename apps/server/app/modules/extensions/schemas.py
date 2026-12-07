"""Bot 本地扩展（Plugins / Skills / MCP）的数据结构与契约模型。

设计原则：
- 与标准社区目录约定兼容：`SKILL.md`（frontmatter + Markdown 正文）、`mcp.json`
  （`mcpServers` 映射或 `servers` 数组）、`plugin.json`（打包 skills + mcp + prompt）；
- Bot 挂载配置存储在现有 `Bot.params["extensions"]` 中，零数据库破坏性迁移；
- 对外契约（OpenAPI）严格有界，防止超大提示词/配置撑爆上下文或数据库。
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

ExtensionSource = Literal["server", "local", "plugin"]
McpTransport = Literal["streamable_http", "sse", "stdio"]


def _normalize_slug(value: str, *, field_name: str, max_len: int = 64) -> str:
    cleaned = value.strip()
    if not cleaned:
        msg = f"{field_name} 不能为空"
        raise ValueError(msg)
    if len(cleaned) > max_len:
        msg = f"{field_name} 长度不能超过 {max_len}"
        raise ValueError(msg)
    return cleaned


class BotSkillSpec(BaseModel):
    """单个 Skill 定义（通常由 SKILL.md 解析而来）。"""

    id: str = Field(min_length=1, max_length=64, description="Skill 唯一标识（slug）")
    name: str = Field(min_length=1, max_length=64, description="展示名称")
    description: str = Field(default="", max_length=512, description="简短用途说明")
    content: str = Field(default="", max_length=16_000, description="Skill 指令正文（Markdown）")
    tags: list[str] = Field(default_factory=list, max_length=16, description="标签或触发关键词")
    enabled: bool = Field(default=True, description="是否启用")
    source: ExtensionSource = Field(default="local", description="来源：server/local/plugin")
    plugin_id: str | None = Field(default=None, max_length=64, description="所属插件 ID（可选）")

    @field_validator("id")
    @classmethod
    def _clean_id(cls, value: str) -> str:
        return _normalize_slug(value, field_name="Skill ID")


class BotMcpServerSpec(BaseModel):
    """单个 MCP Server 配置（支持 Streamable HTTP / SSE / 本地 stdio）。"""

    id: str = Field(min_length=1, max_length=32, description="MCP Server 别名")
    name: str = Field(min_length=1, max_length=64, description="展示名称")
    transport: McpTransport = Field(
        default="streamable_http",
        description="传输协议：streamable_http / sse / stdio",
    )
    enabled: bool = Field(default=True, description="是否启用")
    # HTTP / SSE 参数
    url: str | None = Field(default=None, max_length=2048, description="HTTP/SSE MCP 端点地址")
    headers: dict[str, str] = Field(default_factory=dict, description="附加 HTTP 请求头")
    # stdio 参数
    command: str | None = Field(default=None, max_length=256, description="stdio 可执行命令名")
    args: list[str] = Field(default_factory=list, max_length=32, description="stdio 命令行参数")
    env: dict[str, str] = Field(default_factory=dict, description="stdio 额外环境变量")
    cwd: str | None = Field(default=None, max_length=512, description="stdio 工作目录（可选）")
    # 运行约束
    timeout_seconds: float = Field(default=15.0, ge=1.0, le=60.0, description="单次调用超时（秒）")
    allowed_tools: list[str] | None = Field(
        default=None,
        max_length=64,
        description="允许暴露给模型的 MCP 工具名白名单（为空表示全部暴露）",
    )
    source: ExtensionSource = Field(default="local", description="来源：server/local/plugin")
    plugin_id: str | None = Field(default=None, max_length=64, description="所属插件 ID（可选）")

    @field_validator("id")
    @classmethod
    def _clean_id(cls, value: str) -> str:
        return _normalize_slug(value, field_name="MCP Server ID", max_len=32)


class BotPluginSpec(BaseModel):
    """插件包定义（由 plugin.json + 同目录 skills/mcp 组装）。"""

    id: str = Field(min_length=1, max_length=64, description="插件唯一标识")
    name: str = Field(min_length=1, max_length=64, description="插件名称")
    version: str = Field(default="0.1.0", max_length=32, description="版本号")
    description: str = Field(default="", max_length=512, description="插件简介")
    enabled: bool = Field(default=True, description="是否启用")
    prompt_append: str | None = Field(
        default=None, max_length=8_000, description="附加到系统提示词的插件说明"
    )
    skills: list[BotSkillSpec] = Field(default_factory=list, max_length=32)
    mcp_servers: list[BotMcpServerSpec] = Field(default_factory=list, max_length=16)
    recommended_tools: list[str] = Field(
        default_factory=list, max_length=32, description="推荐同时开启的内置工具名"
    )
    source: Literal["server", "local"] = Field(default="local", description="来源：server/local")

    @field_validator("id")
    @classmethod
    def _clean_id(cls, value: str) -> str:
        return _normalize_slug(value, field_name="Plugin ID")


class BotExtensionsConfig(BaseModel):
    """单个 Bot 的扩展挂载配置（持久化在 Bot.params['extensions']）。"""

    server_plugins: list[str] = Field(
        default_factory=list, max_length=32, description="启用的服务端目录插件 ID"
    )
    server_skills: list[str] = Field(
        default_factory=list, max_length=64, description="启用的服务端目录 Skill ID"
    )
    server_mcp_servers: list[str] = Field(
        default_factory=list, max_length=32, description="启用的服务端目录 MCP Server ID"
    )
    local_plugins: list[BotPluginSpec] = Field(
        default_factory=list, max_length=16, description="客户端本地导入的插件包"
    )
    local_skills: list[BotSkillSpec] = Field(
        default_factory=list, max_length=32, description="客户端本地导入的 Skills"
    )
    local_mcp_servers: list[BotMcpServerSpec] = Field(
        default_factory=list, max_length=16, description="客户端本地导入/配置的 MCP Servers"
    )


class BuiltinToolOut(BaseModel):
    """服务端内置工具元数据（供 Bot 编辑器勾选）。"""

    name: str
    description: str
    parameters: dict[str, Any] = Field(default_factory=dict)


class BotExtensionCatalogOut(BaseModel):
    """服务端本地扩展目录快照 + 内置工具目录。"""

    extensions_dir: str = Field(description="服务端本地扩展目录路径")
    directory_exists: bool = Field(description="目录是否存在")
    loaded_at: datetime = Field(description="最近一次扫描时间（UTC）")
    stdio_enabled: bool = Field(description="服务端是否允许 stdio MCP")
    can_run_user_stdio: bool = Field(description="当前用户是否允许运行自定义 stdio MCP")
    stdio_allowlist: list[str] = Field(default_factory=list, description="允许的 stdio 命令白名单")
    builtin_tools: list[BuiltinToolOut] = Field(default_factory=list)
    plugins: list[BotPluginSpec] = Field(default_factory=list)
    skills: list[BotSkillSpec] = Field(default_factory=list)
    mcp_servers: list[BotMcpServerSpec] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list, description="扫描或解析告警")


class McpToolSummaryOut(BaseModel):
    """MCP Server 暴露的单个工具摘要。"""

    name: str = Field(description="MCP 原始工具名")
    registered_name: str = Field(description="注册到模型的命名空间工具名")
    description: str = Field(default="")
    input_schema: dict[str, Any] = Field(default_factory=dict)


class McpProbeRequest(BaseModel):
    """探测 MCP Server 连通性与工具列表（支持服务端目录 ID 或内联配置）。"""

    server_id: str | None = Field(
        default=None, max_length=32, description="服务端扩展目录中的 MCP Server ID"
    )
    server: BotMcpServerSpec | None = Field(
        default=None, description="内联 MCP Server 配置（客户端本地导入/编辑时探测）"
    )


class McpProbeOut(BaseModel):
    """MCP 探测结果。"""

    ok: bool
    server_id: str
    transport: McpTransport
    protocol_version: str | None = None
    server_name: str | None = None
    server_version: str | None = None
    latency_ms: int = 0
    tools: list[McpToolSummaryOut] = Field(default_factory=list)
    error: str | None = None


__all__ = [
    "BotExtensionCatalogOut",
    "BotExtensionsConfig",
    "BotMcpServerSpec",
    "BotPluginSpec",
    "BotSkillSpec",
    "BuiltinToolOut",
    "ExtensionSource",
    "McpProbeOut",
    "McpProbeRequest",
    "McpToolSummaryOut",
    "McpTransport",
]
