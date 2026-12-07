"""服务端本地扩展目录热装载器（Skills / Plugins / MCP）。

目录约定（根目录由 `BOT_EXTENSIONS_DIR` 配置，默认 `extensions/`）：
```
extensions/
├── skills/
│   ├── code-review/SKILL.md
│   └── helper.md
├── mcp.json                    # {"mcpServers": {...}} 或 {"servers": [...]}
├── mcp/
│   └── local-tools.json
└── plugins/
    └── my-plugin/
        ├── plugin.json         # {"id", "name", "version", "description", "prompt_append", ...}
        ├── mcp.json            # 可选：插件自带 MCP 配置
        └── skills/
            └── sub-skill/SKILL.md
```
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import structlog

from app.core.config import Settings
from app.modules.extensions.schemas import (
    BotExtensionsConfig,
    BotMcpServerSpec,
    BotPluginSpec,
    BotSkillSpec,
    ExtensionSource,
    McpTransport,
)

logger = structlog.get_logger(__name__)

_SLUG_RE = re.compile(r"[^a-zA-Z0-9_-]+")
_MAX_PROMPT_INJECTION_CHARS = 18_000


def _as_extension_source(source: str) -> ExtensionSource:
    if source == "server":
        return "server"
    if source == "plugin":
        return "plugin"
    return "local"


def sanitize_slug(raw: str, *, fallback: str = "item", max_len: int = 64) -> str:
    cleaned = _SLUG_RE.sub("-", raw.strip()).strip("-_")
    if not cleaned:
        cleaned = fallback
    return cleaned[:max_len]


def parse_skill_markdown(
    text: str,
    *,
    fallback_id: str,
    source: str = "server",
    plugin_id: str | None = None,
) -> BotSkillSpec:
    """解析标准 SKILL.md（YAML frontmatter + Markdown 正文）。"""
    normalized = text.replace("\r\n", "\n").lstrip("\ufeff")
    frontmatter: dict[str, Any] = {}
    body = normalized

    if normalized.startswith("---\n"):
        end_idx = normalized.find("\n---", 4)
        if end_idx != -1:
            raw_header = normalized[4:end_idx]
            rest = normalized[end_idx + 4 :]
            body = rest.lstrip("\n")
            frontmatter = _parse_simple_frontmatter(raw_header)

    raw_name = str(frontmatter.get("name") or fallback_id).strip() or fallback_id
    raw_id = str(frontmatter.get("id") or raw_name or fallback_id)
    skill_id = sanitize_slug(raw_id, fallback=sanitize_slug(fallback_id), max_len=64)
    description = str(frontmatter.get("description") or "").strip()[:512]
    tags_raw = frontmatter.get("tags") or frontmatter.get("triggers") or []
    if isinstance(tags_raw, str):
        tags = [item.strip() for item in tags_raw.split(",") if item.strip()][:16]
    elif isinstance(tags_raw, list):
        tags = [str(item).strip() for item in tags_raw if str(item).strip()][:16]
    else:
        tags = []

    content = body.strip()[:16_000]
    if not description and content:
        for line in content.splitlines():
            stripped = line.strip().lstrip("#").strip()
            if stripped:
                description = stripped[:200]
                break

    return BotSkillSpec(
        id=skill_id,
        name=raw_name[:64],
        description=description,
        content=content,
        tags=tags,
        enabled=True,
        source=_as_extension_source(source),
        plugin_id=plugin_id,
    )


def _parse_simple_frontmatter(raw: str) -> dict[str, Any]:
    """轻量 frontmatter 解析器（零额外依赖），支持标量、引号、行内数组与短列表。"""
    result: dict[str, Any] = {}
    current_key: str | None = None
    list_buf: list[str] = []

    def _flush_list() -> None:
        nonlocal current_key, list_buf
        if current_key is not None and list_buf:
            result[current_key] = list(list_buf)
        current_key = None
        list_buf = []

    for raw_line in raw.splitlines():
        line = raw_line.rstrip()
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("- ") and current_key is not None:
            list_buf.append(_unquote(stripped[2:].strip()))
            continue
        if ":" in line and not line.startswith((" ", "\t")):
            _flush_list()
            key, _, val = line.partition(":")
            key = key.strip().lower()
            val_str = val.strip()
            if not key:
                continue
            if val_str == "":
                current_key = key
                list_buf = []
                continue
            if val_str.startswith("[") and val_str.endswith("]"):
                inner = val_str[1:-1].strip()
                result[key] = (
                    [_unquote(part.strip()) for part in inner.split(",") if part.strip()]
                    if inner
                    else []
                )
            else:
                result[key] = _unquote(val_str)
    _flush_list()
    return result


def _unquote(value: str) -> str:
    if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
        return value[1:-1]
    return value


def parse_mcp_json(
    data: Any,
    *,
    source: str = "server",
    plugin_id: str | None = None,
) -> tuple[list[BotMcpServerSpec], list[str]]:
    """解析 mcp.json（兼容 Claude/Cursor `mcpServers` 对象与 `servers` 数组）。"""
    servers: list[BotMcpServerSpec] = []
    warnings: list[str] = []
    src = _as_extension_source(source)

    entries: list[tuple[str, dict[str, Any]]] = []
    if isinstance(data, dict):
        if isinstance(data.get("mcpServers"), dict):
            for key, value in data["mcpServers"].items():
                if isinstance(value, dict):
                    entries.append((str(key), value))
                else:
                    warnings.append(f"mcpServers.{key} 不是合法对象，已跳过")
        elif isinstance(data.get("servers"), list):
            for idx, item in enumerate(data["servers"]):
                if isinstance(item, dict):
                    key = str(item.get("id") or item.get("name") or f"mcp-{idx + 1}")
                    entries.append((key, item))
                else:
                    warnings.append(f"servers[{idx}] 不是合法对象，已跳过")
        elif "url" in data or "command" in data:
            entries.append((str(data.get("id") or data.get("name") or "mcp-server"), data))
        else:
            warnings.append("mcp.json 缺少 mcpServers / servers 字段")
    elif isinstance(data, list):
        for idx, item in enumerate(data):
            if isinstance(item, dict):
                entries.append((str(item.get("id") or item.get("name") or f"mcp-{idx + 1}"), item))
    else:
        warnings.append("mcp.json 根节点必须是对象或数组")

    for raw_key, item in entries:
        try:
            server_id = sanitize_slug(str(item.get("id") or raw_key), fallback="mcp", max_len=32)
            name = str(item.get("name") or raw_key or server_id).strip()[:64] or server_id
            url = str(item["url"]).strip() if item.get("url") else None
            command = str(item["command"]).strip() if item.get("command") else None
            raw_transport = str(item.get("transport") or item.get("type") or "").strip().lower()

            transport: McpTransport
            if raw_transport in {"stdio"}:
                transport = "stdio"
            elif raw_transport in {"sse"}:
                transport = "sse"
            elif raw_transport in {"http", "streamable_http", "streamable-http"}:
                transport = "streamable_http"
            elif command and not url:
                transport = "stdio"
            else:
                transport = "streamable_http"

            args_raw = item.get("args") or []
            args = [str(a) for a in args_raw][:32] if isinstance(args_raw, list) else []
            env_raw = item.get("env") or {}
            env = {str(k): str(v) for k, v in env_raw.items()} if isinstance(env_raw, dict) else {}
            headers_raw = item.get("headers") or {}
            headers = (
                {str(k): str(v) for k, v in headers_raw.items()}
                if isinstance(headers_raw, dict)
                else {}
            )
            allowed_raw = item.get("allowed_tools")
            allowed_tools = (
                [str(t).strip() for t in allowed_raw if str(t).strip()][:64]
                if isinstance(allowed_raw, list)
                else None
            )
            timeout_raw = item.get("timeout_seconds") or item.get("timeout") or 15.0
            timeout_seconds = max(1.0, min(float(timeout_raw), 60.0))
            enabled = bool(item.get("enabled", True))
            cwd = str(item["cwd"]).strip() if item.get("cwd") else None

            servers.append(
                BotMcpServerSpec(
                    id=server_id,
                    name=name,
                    transport=transport,
                    enabled=enabled,
                    url=url,
                    headers=headers,
                    command=command,
                    args=args,
                    env=env,
                    cwd=cwd,
                    timeout_seconds=timeout_seconds,
                    allowed_tools=allowed_tools,
                    source=src,
                    plugin_id=plugin_id,
                )
            )
        except Exception as exc:
            warnings.append(f"解析 MCP {raw_key} 失败: {exc}")

    return servers, warnings


@dataclass(slots=True)
class ExtensionCatalogSnapshot:
    extensions_dir: str
    directory_exists: bool
    loaded_at: datetime
    plugins: list[BotPluginSpec] = field(default_factory=list)
    skills: list[BotSkillSpec] = field(default_factory=list)
    mcp_servers: list[BotMcpServerSpec] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def plugin_map(self) -> dict[str, BotPluginSpec]:
        return {item.id: item for item in self.plugins}

    def skill_map(self) -> dict[str, BotSkillSpec]:
        return {item.id: item for item in self.skills}

    def mcp_map(self) -> dict[str, BotMcpServerSpec]:
        out: dict[str, BotMcpServerSpec] = {item.id: item for item in self.mcp_servers}
        for plugin in self.plugins:
            for srv in plugin.mcp_servers:
                out.setdefault(srv.id, srv)
        return out


def _builtin_skills() -> list[BotSkillSpec]:
    """内置默认 Skills（无需额外文件即出现在扩展目录中，可被同名服务端文件覆盖）。"""
    return [
        BotSkillSpec(
            id="find-skills",
            name="find-skills（技能与工具发现）",
            description="搜索并推荐当前已装载的 Skills、Plugins、MCP 与内置工具",
            content=(
                "当用户询问「有哪些技能/工具」、输入 `/find-skills` 或需要查找合适能力时：\n"
                "1. 调用 `find_skills` 工具检索所有已装载的 Skills、Plugins、MCP 与内置工具；\n"
                "2. 按分类清晰列出名称、用途与使用方式（如输入 `/` 唤起工具指令菜单）。"
            ),
            tags=["skills", "find-skills", "tools", "discovery"],
            enabled=True,
            source="server",
        ),
        BotSkillSpec(
            id="summarize-context",
            name="总结上文（全群发言汇总）",
            description="读取群聊所有成员的近期发言，按议题、发言人观点与待办生成结构化总结",
            content=(
                "当用户要求「总结上文」「总结群聊」或输入 `/summarize` 时：\n"
                "1. 优先调用 `summarize_conversation` 工具拉取近期群聊记录（默认 50 条）；\n"
                "2. 务必覆盖群内**所有发言成员**的关键内容（依据 `[发言人]:` 归属），"
                "不要只总结最后一条消息；\n"
                "3. 按「核心议题与结论」「各成员主要观点」「待办事项与后续行动」结构化输出。"
            ),
            tags=["summary", "summarize", "总结", "群聊"],
            enabled=True,
            source="server",
        ),
    ]


def scan_extensions_dir(root: Path) -> ExtensionCatalogSnapshot:
    """扫描服务端本地扩展目录（skills/、plugins/、mcp.json、mcp/*.json），并合并内置默认 Skills。"""
    resolved = root.resolve()
    now = datetime.now(UTC)
    if not resolved.exists() or not resolved.is_dir():
        return ExtensionCatalogSnapshot(
            extensions_dir=str(resolved),
            directory_exists=False,
            loaded_at=now,
            skills=_builtin_skills(),
        )

    warnings: list[str] = []
    skills: list[BotSkillSpec] = []
    mcp_servers: list[BotMcpServerSpec] = []
    plugins: list[BotPluginSpec] = []

    # 1. Standalone skills: skills/<name>/SKILL.md or skills/*.md
    skills_dir = resolved / "skills"
    if skills_dir.is_dir():
        skills.extend(
            _scan_skills_folder(skills_dir, source="server", plugin_id=None, warnings=warnings)
        )
    existing_skill_ids = {s.id for s in skills}
    for builtin in _builtin_skills():
        if builtin.id not in existing_skill_ids:
            skills.append(builtin)

    # 2. Standalone MCP configs: mcp.json and mcp/*.json
    mcp_files: list[Path] = []
    root_mcp = resolved / "mcp.json"
    if root_mcp.is_file():
        mcp_files.append(root_mcp)
    mcp_dir = resolved / "mcp"
    if mcp_dir.is_dir():
        mcp_files.extend(sorted(mcp_dir.glob("*.json")))

    seen_mcp: set[str] = set()
    for mcp_path in mcp_files:
        try:
            raw = json.loads(mcp_path.read_text(encoding="utf-8"))
        except Exception as exc:
            warnings.append(f"读取 {mcp_path.name} 失败: {exc}")
            continue
        parsed_servers, parse_warnings = parse_mcp_json(raw, source="server")
        warnings.extend(f"{mcp_path.name}: {msg}" for msg in parse_warnings)
        for srv in parsed_servers:
            if srv.id in seen_mcp:
                warnings.append(f"重复的 MCP Server ID '{srv.id}'（{mcp_path.name}），已跳过")
                continue
            seen_mcp.add(srv.id)
            mcp_servers.append(srv)

    # 3. Plugins: plugins/<name>/plugin.json (+ optional sibling skills/ & mcp.json)
    plugins_dir = resolved / "plugins"
    if plugins_dir.is_dir():
        seen_plugins: set[str] = set()
        for entry in sorted(plugins_dir.iterdir()):
            if not entry.is_dir():
                continue
            manifest_path = entry / "plugin.json"
            if not manifest_path.is_file():
                continue
            plugin = _load_plugin_dir(entry, manifest_path, warnings=warnings)
            if plugin is None:
                continue
            if plugin.id in seen_plugins:
                warnings.append(f"重复的 Plugin ID '{plugin.id}'（{entry.name}），已跳过")
                continue
            seen_plugins.add(plugin.id)
            plugins.append(plugin)

    return ExtensionCatalogSnapshot(
        extensions_dir=str(resolved),
        directory_exists=True,
        loaded_at=now,
        plugins=plugins,
        skills=skills,
        mcp_servers=mcp_servers,
        warnings=warnings,
    )


def _scan_skills_folder(
    folder: Path,
    *,
    source: str,
    plugin_id: str | None,
    warnings: list[str],
) -> list[BotSkillSpec]:
    items: list[BotSkillSpec] = []
    seen: set[str] = set()
    for entry in sorted(folder.iterdir()):
        skill_file: Path | None = None
        fallback_id = entry.stem
        if entry.is_dir():
            for candidate in ("SKILL.md", "skill.md"):
                path = entry / candidate
                if path.is_file():
                    skill_file = path
                    fallback_id = entry.name
                    break
        elif entry.is_file() and entry.suffix.lower() == ".md":
            skill_file = entry
        if skill_file is None:
            continue
        try:
            text = skill_file.read_text(encoding="utf-8")
            spec = parse_skill_markdown(
                text, fallback_id=fallback_id, source=source, plugin_id=plugin_id
            )
        except Exception as exc:
            warnings.append(f"解析 Skill {skill_file.name} 失败: {exc}")
            continue
        if spec.id in seen:
            warnings.append(f"重复的 Skill ID '{spec.id}'，已跳过")
            continue
        seen.add(spec.id)
        items.append(spec)
    return items


def _load_plugin_dir(
    plugin_dir: Path,
    manifest_path: Path,
    *,
    warnings: list[str],
) -> BotPluginSpec | None:
    try:
        raw = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception as exc:
        warnings.append(f"读取插件 {plugin_dir.name}/plugin.json 失败: {exc}")
        return None
    if not isinstance(raw, dict):
        warnings.append(f"插件 {plugin_dir.name}/plugin.json 必须是 JSON 对象")
        return None

    plugin_id = sanitize_slug(str(raw.get("id") or plugin_dir.name), fallback="plugin", max_len=64)
    name = str(raw.get("name") or plugin_id).strip()[:64] or plugin_id
    version = str(raw.get("version") or "0.1.0").strip()[:32]
    description = str(raw.get("description") or "").strip()[:512]
    prompt_append = str(raw["prompt_append"]).strip()[:8_000] if raw.get("prompt_append") else None
    rec_raw = raw.get("recommended_tools") or raw.get("tools") or []
    recommended_tools = (
        [str(t).strip() for t in rec_raw if str(t).strip()][:32]
        if isinstance(rec_raw, list)
        else []
    )

    # Skills inside plugin: manifest inline + plugin_dir/skills/
    plugin_skills: list[BotSkillSpec] = []
    seen_skills: set[str] = set()
    inline_skills = raw.get("skills")
    if isinstance(inline_skills, list):
        for idx, item in enumerate(inline_skills):
            if isinstance(item, dict):
                try:
                    spec = BotSkillSpec.model_validate(
                        {
                            "id": item.get("id") or f"{plugin_id}-skill-{idx + 1}",
                            "name": item.get("name") or item.get("id") or f"Skill {idx + 1}",
                            "description": item.get("description") or "",
                            "content": item.get("content") or "",
                            "tags": item.get("tags") or [],
                            "enabled": bool(item.get("enabled", True)),
                            "source": "plugin",
                            "plugin_id": plugin_id,
                        }
                    )
                    if spec.id not in seen_skills:
                        seen_skills.add(spec.id)
                        plugin_skills.append(spec)
                except Exception as exc:
                    warnings.append(f"插件 {plugin_id} 内联 skill[{idx}] 无效: {exc}")
    skills_subdir = plugin_dir / "skills"
    if skills_subdir.is_dir():
        for spec in _scan_skills_folder(
            skills_subdir, source="plugin", plugin_id=plugin_id, warnings=warnings
        ):
            if spec.id not in seen_skills:
                seen_skills.add(spec.id)
                plugin_skills.append(spec)

    # MCP servers inside plugin: manifest mcpServers + plugin_dir/mcp.json
    plugin_mcps: list[BotMcpServerSpec] = []
    seen_mcps: set[str] = set()
    if "mcpServers" in raw or "mcp_servers" in raw:
        mcp_payload = (
            {"mcpServers": raw["mcpServers"]}
            if isinstance(raw.get("mcpServers"), dict)
            else {"servers": raw.get("mcp_servers")}
        )
        parsed, parse_warn = parse_mcp_json(mcp_payload, source="plugin", plugin_id=plugin_id)
        warnings.extend(f"插件 {plugin_id}: {msg}" for msg in parse_warn)
        for srv in parsed:
            if srv.id not in seen_mcps:
                seen_mcps.add(srv.id)
                plugin_mcps.append(srv)

    plugin_mcp_file = plugin_dir / "mcp.json"
    if plugin_mcp_file.is_file():
        try:
            mcp_data = json.loads(plugin_mcp_file.read_text(encoding="utf-8"))
            parsed, parse_warn = parse_mcp_json(mcp_data, source="plugin", plugin_id=plugin_id)
            warnings.extend(f"插件 {plugin_id}/mcp.json: {msg}" for msg in parse_warn)
            for srv in parsed:
                if srv.id not in seen_mcps:
                    seen_mcps.add(srv.id)
                    plugin_mcps.append(srv)
        except Exception as exc:
            warnings.append(f"读取插件 {plugin_id}/mcp.json 失败: {exc}")

    return BotPluginSpec(
        id=plugin_id,
        name=name,
        version=version,
        description=description,
        enabled=bool(raw.get("enabled", True)),
        prompt_append=prompt_append,
        skills=plugin_skills[:32],
        mcp_servers=plugin_mcps[:16],
        recommended_tools=recommended_tools,
        source="server",
    )


class ExtensionCatalogManager:
    """进程内服务端扩展目录缓存，支持按需热重载。"""

    def __init__(self) -> None:
        self._cached_dir: str | None = None
        self._snapshot: ExtensionCatalogSnapshot | None = None

    def get(self, settings: Settings, *, force_reload: bool = False) -> ExtensionCatalogSnapshot:
        target = str(Path(settings.bot_extensions_dir).resolve())
        if force_reload or self._snapshot is None or self._cached_dir != target:
            self._snapshot = scan_extensions_dir(Path(target))
            self._cached_dir = target
            logger.info(
                "bot_extensions_catalog_loaded",
                extensions_dir=target,
                exists=self._snapshot.directory_exists,
                plugins=len(self._snapshot.plugins),
                skills=len(self._snapshot.skills),
                mcp_servers=len(self._snapshot.mcp_servers),
                warnings=len(self._snapshot.warnings),
            )
        return self._snapshot

    def reset(self) -> None:
        self._cached_dir = None
        self._snapshot = None


_catalog_manager = ExtensionCatalogManager()


def get_extension_catalog(
    settings: Settings, *, force_reload: bool = False
) -> ExtensionCatalogSnapshot:
    return _catalog_manager.get(settings, force_reload=force_reload)


def reset_extension_catalog() -> None:
    _catalog_manager.reset()


@dataclass(slots=True)
class ResolvedBotExtensions:
    """某个 Bot 运行时解析出的最终扩展集合。"""

    prompt_appendix: str
    mcp_servers: list[tuple[BotMcpServerSpec, bool]]  # (spec, is_trusted_server_source)
    extra_builtin_tools: list[str]
    active_skill_ids: list[str]
    active_plugin_ids: list[str]


def parse_bot_extensions_config(raw: Any) -> BotExtensionsConfig:
    """安全解析 Bot.params['extensions']；非法配置降级为空而不崩溃。"""
    if raw is None:
        return BotExtensionsConfig()
    if isinstance(raw, BotExtensionsConfig):
        return raw
    if not isinstance(raw, dict):
        return BotExtensionsConfig()
    try:
        return BotExtensionsConfig.model_validate(raw)
    except Exception as exc:
        logger.warning("bot_extensions_config_invalid", error=str(exc))
        return BotExtensionsConfig()


def resolve_bot_extensions(
    raw_config: Any,
    catalog: ExtensionCatalogSnapshot,
) -> ResolvedBotExtensions:
    """将 Bot 的挂载配置与服务端本地目录合并，生成提示词增量 + MCP 列表 + 推荐工具。"""
    cfg = parse_bot_extensions_config(raw_config)
    plugin_map = catalog.plugin_map()
    skill_map = catalog.skill_map()
    mcp_map = catalog.mcp_map()

    prompt_sections: list[str] = []
    mcp_entries: list[tuple[BotMcpServerSpec, bool]] = []
    seen_mcp_ids: set[str] = set()
    extra_tools: list[str] = []
    seen_tools: set[str] = set()
    active_skill_ids: list[str] = []
    active_plugin_ids: list[str] = []

    def _add_skill(skill: BotSkillSpec) -> None:
        if not skill.enabled:
            return
        body = skill.content.strip()
        if not body:
            return
        active_skill_ids.append(skill.id)
        header = f"### Skill: {skill.name} ({skill.id})"
        if skill.description:
            header += f"\n> {skill.description}"
        prompt_sections.append(f"{header}\n\n{body}")

    def _add_mcp(srv: BotMcpServerSpec, *, trusted: bool) -> None:
        if not srv.enabled or srv.id in seen_mcp_ids:
            return
        seen_mcp_ids.add(srv.id)
        mcp_entries.append((srv, trusted))

    def _add_plugin(plugin: BotPluginSpec, *, trusted: bool) -> None:
        if not plugin.enabled:
            return
        active_plugin_ids.append(plugin.id)
        if plugin.prompt_append:
            prompt_sections.append(
                f"### Plugin: {plugin.name} ({plugin.id}@{plugin.version})\n\n"
                f"{plugin.prompt_append.strip()}"
            )
        for skill in plugin.skills:
            _add_skill(skill)
        for srv in plugin.mcp_servers:
            _add_mcp(srv, trusted=trusted)
        for tool_name in plugin.recommended_tools:
            if tool_name and tool_name not in seen_tools:
                seen_tools.add(tool_name)
                extra_tools.append(tool_name)

    # 1. Server-catalog mounted items (trusted server source)
    for pid in cfg.server_plugins:
        plugin = plugin_map.get(pid)
        if plugin is not None:
            _add_plugin(plugin, trusted=True)

    for sid in cfg.server_skills:
        skill = skill_map.get(sid)
        if skill is not None:
            _add_skill(skill)

    for mid in cfg.server_mcp_servers:
        srv = mcp_map.get(mid)
        if srv is not None:
            _add_mcp(srv, trusted=True)

    # 2. Bot-local imported items (user-supplied)
    for plugin in cfg.local_plugins:
        _add_plugin(plugin, trusted=False)

    for skill in cfg.local_skills:
        _add_skill(skill)

    for srv in cfg.local_mcp_servers:
        _add_mcp(srv, trusted=False)

    appendix = ""
    if prompt_sections:
        joined = "## 已装载的本地扩展指令（Plugins & Skills）\n\n" + "\n\n---\n\n".join(
            prompt_sections
        )
        appendix = joined[:_MAX_PROMPT_INJECTION_CHARS]

    return ResolvedBotExtensions(
        prompt_appendix=appendix,
        mcp_servers=mcp_entries,
        extra_builtin_tools=extra_tools,
        active_skill_ids=active_skill_ids,
        active_plugin_ids=active_plugin_ids,
    )


__all__ = [
    "ExtensionCatalogManager",
    "ExtensionCatalogSnapshot",
    "ResolvedBotExtensions",
    "get_extension_catalog",
    "parse_bot_extensions_config",
    "parse_mcp_json",
    "parse_skill_markdown",
    "reset_extension_catalog",
    "resolve_bot_extensions",
    "sanitize_slug",
    "scan_extensions_dir",
]
