"""MCP (Model Context Protocol) 客户端运行时：Streamable HTTP / SSE / 本地 stdio。

安全护栏：
1. `stdio` 仅使用 `asyncio.create_subprocess_exec`（永不经过 shell），严格校验
   可执行文件名白名单（`BOT_MCP_STDIO_ALLOWLIST`）与权限策略（服务端目录或管理员，
   或显式开启 `BOT_MCP_ALLOW_USER_STDIO`）；
2. HTTP / SSE 仅允许 `http://` / `https://`，可选禁止访问内网/环回地址；
3. 所有握手、发现、调用均受超时保护（不超过 `settings.bot_mcp_max_timeout_seconds`）；
4. 工具名统一做命名空间隔离（`mcp__<server_id>__<tool_name>`，长度 ≤ 64），返回值截断防撑爆上下文。
"""

from __future__ import annotations

import asyncio
import contextlib
import ipaddress
import json
import os
import re
import shutil
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx
import structlog

from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.modules.ai.tools import ToolContext
from app.modules.extensions.schemas import BotMcpServerSpec, McpProbeOut, McpToolSummaryOut

logger = structlog.get_logger(__name__)

_MCP_PROTOCOL_VERSION = "2024-11-05"
_SAFE_IDENT_RE = re.compile(r"[^a-zA-Z0-9_-]+")
_MAX_TOOL_OUTPUT_CHARS = 24_000
_WINDOWS_SUFFIXES = (".exe", ".cmd", ".bat", ".com")


@dataclass(slots=True)
class McpRemoteTool:
    name: str
    description: str
    input_schema: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class McpServerInfo:
    protocol_version: str | None = None
    server_name: str | None = None
    server_version: str | None = None


def make_mcp_tool_name(
    server_id: str,
    tool_name: str,
    used_names: set[str] | None = None,
) -> str:
    """生成符合 OpenAI function 名称规范（≤64 字符、`[a-zA-Z0-9_-]`）的命名空间工具名。"""
    s_part = _SAFE_IDENT_RE.sub("_", server_id.strip()).strip("_") or "mcp"
    t_part = _SAFE_IDENT_RE.sub("_", tool_name.strip()).strip("_") or "tool"
    prefix = f"mcp__{s_part[:20]}__"
    budget = 64 - len(prefix)
    base = f"{prefix}{t_part[:budget]}"
    if used_names is None or base not in used_names:
        if used_names is not None:
            used_names.add(base)
        return base
    index = 2
    while True:
        suffix = f"_{index}"
        candidate = f"{base[: 64 - len(suffix)]}{suffix}"
        if candidate not in used_names:
            used_names.add(candidate)
            return candidate
        index += 1


def _normalize_command_name(command: str) -> str:
    base = Path(command).name.lower()
    for suffix in _WINDOWS_SUFFIXES:
        if base.endswith(suffix):
            base = base[: -len(suffix)]
            break
    return base


def validate_mcp_server_policy(
    server: BotMcpServerSpec,
    settings: Settings,
    *,
    is_trusted_server_source: bool,
    owner_is_superuser: bool,
) -> None:
    """校验单个 MCP Server 是否满足传输与安全策略。"""
    if server.transport == "stdio":
        if not settings.bot_mcp_stdio_enabled:
            raise AppError(
                ErrorCode.FORBIDDEN,
                "服务端已禁用 stdio MCP 子进程执行",
                status_code=403,
            )
        if (
            not is_trusted_server_source
            and not owner_is_superuser
            and not settings.bot_mcp_allow_user_stdio
        ):
            raise AppError(
                ErrorCode.FORBIDDEN,
                "仅管理员或服务端目录配置允许执行 stdio MCP（可开启 BOT_MCP_ALLOW_USER_STDIO）",
                status_code=403,
            )
        command = (server.command or "").strip()
        if not command:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                f"stdio MCP '{server.id}' 缺少 command",
                status_code=422,
            )
        if any(ch in command for ch in ("\n", "\r", "\0", ";", "|", "&", "`", "$")):
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                f"stdio MCP '{server.id}' 命令包含非法字符",
                status_code=422,
            )
        if ".." in Path(command).parts:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                f"stdio MCP '{server.id}' 命令路径不允许包含 '..'",
                status_code=422,
            )
        allowlist = {_normalize_command_name(item) for item in settings.bot_mcp_stdio_allowlist}
        normalized = _normalize_command_name(command)
        if normalized not in allowlist:
            raise AppError(
                ErrorCode.FORBIDDEN,
                f"命令 '{command}' 不在允许的 stdio MCP 白名单中",
                status_code=403,
                detail={"command": command, "allowlist": sorted(allowlist)},
            )
        if server.cwd:
            cwd_path = Path(server.cwd)
            if ".." in cwd_path.parts or not cwd_path.exists() or not cwd_path.is_dir():
                raise AppError(
                    ErrorCode.VALIDATION_ERROR,
                    f"stdio MCP '{server.id}' 的工作目录无效或不存在",
                    status_code=422,
                )
        return

    # HTTP / SSE URL validation
    url = (server.url or "").strip()
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc or not parsed.hostname:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            f"MCP '{server.id}' 的 URL 必须是合法的 http(s) 地址",
            status_code=422,
        )
    if not settings.bot_mcp_allow_private_urls:
        host = parsed.hostname.lower()
        if host in {"localhost", "127.0.0.1", "::1"} or host.endswith(".local"):
            raise AppError(
                ErrorCode.FORBIDDEN,
                "服务端已禁止 MCP 访问本机/内网地址",
                status_code=403,
            )
        try:
            ip = ipaddress.ip_address(host)
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                raise AppError(
                    ErrorCode.FORBIDDEN,
                    "服务端已禁止 MCP 访问私有网段地址",
                    status_code=403,
                )
        except ValueError:
            pass


class McpClientSession:
    """单个 MCP Server 的异步会话封装（支持 async with 生命周期管理）。"""

    def __init__(
        self,
        server: BotMcpServerSpec,
        settings: Settings,
        *,
        is_trusted_server_source: bool = False,
        owner_is_superuser: bool = False,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self._server = server
        self._settings = settings
        self._trusted = is_trusted_server_source
        self._owner_is_superuser = owner_is_superuser
        self._timeout = min(server.timeout_seconds, settings.bot_mcp_max_timeout_seconds)
        self._next_id = 0
        self._info = McpServerInfo()

        # HTTP / SSE state
        self._external_http = http_client is not None
        self._http: httpx.AsyncClient | None = http_client
        self._session_id: str | None = None
        self._sse_task: asyncio.Task[None] | None = None
        self._sse_endpoint: str | None = None
        self._sse_ready = asyncio.Event()
        self._sse_pending: dict[int, asyncio.Future[dict[str, Any]]] = {}

        # stdio state
        self._proc: asyncio.subprocess.Process | None = None
        self._stdio_lock = asyncio.Lock()

    @property
    def server(self) -> BotMcpServerSpec:
        return self._server

    @property
    def server_info(self) -> McpServerInfo:
        return self._info

    async def __aenter__(self) -> McpClientSession:
        await self.connect()
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.aclose()

    async def connect(self) -> McpServerInfo:
        validate_mcp_server_policy(
            self._server,
            self._settings,
            is_trusted_server_source=self._trusted,
            owner_is_superuser=self._owner_is_superuser,
        )
        if self._server.transport == "stdio":
            await self._start_stdio()
        elif self._server.transport == "sse":
            await self._start_sse()
        else:
            if self._http is None:
                self._http = httpx.AsyncClient(timeout=self._timeout)

        init_result = await self._request(
            "initialize",
            {
                "protocolVersion": _MCP_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {
                    "name": self._settings.app_name,
                    "version": self._settings.app_version,
                },
            },
        )
        server_info_raw = init_result.get("serverInfo")
        self._info = McpServerInfo(
            protocol_version=(
                str(init_result["protocolVersion"]) if init_result.get("protocolVersion") else None
            ),
            server_name=(
                str(server_info_raw.get("name"))
                if isinstance(server_info_raw, dict) and server_info_raw.get("name")
                else None
            ),
            server_version=(
                str(server_info_raw.get("version"))
                if isinstance(server_info_raw, dict) and server_info_raw.get("version")
                else None
            ),
        )
        await self._notify("notifications/initialized", {})
        return self._info

    async def list_tools(self) -> list[McpRemoteTool]:
        result = await self._request("tools/list", {})
        raw_tools = result.get("tools")
        if not isinstance(raw_tools, list):
            return []
        allow = (
            {name.strip() for name in self._server.allowed_tools if name.strip()}
            if self._server.allowed_tools is not None
            else None
        )
        tools: list[McpRemoteTool] = []
        for item in raw_tools:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or "").strip()
            if not name:
                continue
            if allow is not None and name not in allow:
                continue
            desc = str(item.get("description") or "").strip()[:1024]
            schema_raw = item.get("inputSchema") or item.get("input_schema")
            schema: dict[str, Any] = (
                dict(schema_raw)
                if isinstance(schema_raw, dict)
                else {"type": "object", "properties": {}}
            )
            schema.setdefault("type", "object")
            if schema.get("type") == "object":
                schema.setdefault("properties", {})
            tools.append(McpRemoteTool(name=name, description=desc, input_schema=schema))
        return tools

    async def call_tool(self, tool_name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        result = await self._request(
            "tools/call",
            {"name": tool_name, "arguments": arguments},
        )
        is_error = bool(result.get("isError", False))
        content = result.get("content")
        text_parts: list[str] = []
        if isinstance(content, list):
            for block in content:
                if not isinstance(block, dict):
                    text_parts.append(str(block))
                    continue
                btype = block.get("type")
                if btype == "text" and isinstance(block.get("text"), str):
                    text_parts.append(block["text"])
                elif btype == "resource" and isinstance(block.get("resource"), dict):
                    res = block["resource"]
                    text_parts.append(str(res.get("text") or res.get("uri") or res))
                else:
                    text_parts.append(json.dumps(block, ensure_ascii=False, default=str))
        elif content is not None:
            text_parts.append(str(content))

        combined = "\n".join(text_parts).strip()
        if len(combined) > _MAX_TOOL_OUTPUT_CHARS:
            combined = combined[:_MAX_TOOL_OUTPUT_CHARS] + "\n...[输出已截断]"

        if is_error:
            raise AppError(
                ErrorCode.TOOL_EXECUTION_ERROR,
                combined or f"MCP 工具 {tool_name} 返回错误",
                status_code=502,
                detail={"server_id": self._server.id, "tool": tool_name},
            )
        return {
            "server": self._server.id,
            "tool": tool_name,
            "output": combined or json.dumps(result, ensure_ascii=False, default=str),
        }

    async def aclose(self) -> None:
        if self._sse_task is not None:
            self._sse_task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await self._sse_task
            self._sse_task = None
        for fut in self._sse_pending.values():
            if not fut.done():
                fut.cancel()
        self._sse_pending.clear()

        if self._http is not None and not self._external_http:
            with contextlib.suppress(Exception):
                await self._http.aclose()
            self._http = None

        if self._proc is not None:
            proc = self._proc
            self._proc = None
            with contextlib.suppress(Exception):
                if proc.stdin is not None:
                    proc.stdin.close()
            if proc.returncode is None:
                with contextlib.suppress(ProcessLookupError):
                    proc.terminate()
                try:
                    await asyncio.wait_for(proc.wait(), timeout=2.0)
                except TimeoutError:
                    with contextlib.suppress(ProcessLookupError):
                        proc.kill()
                    with contextlib.suppress(Exception):
                        await proc.wait()

    # ------------------------------------------------------------ 传输实现
    def _next_rpc_id(self) -> int:
        self._next_id += 1
        return self._next_id

    async def _request(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        rpc_id = self._next_rpc_id()
        payload = {"jsonrpc": "2.0", "id": rpc_id, "method": method, "params": params}
        async with asyncio.timeout(self._timeout):
            if self._server.transport == "stdio":
                resp = await self._stdio_rpc(rpc_id, payload)
            elif self._server.transport == "sse":
                resp = await self._sse_rpc(rpc_id, payload)
            else:
                resp = await self._streamable_http_rpc(rpc_id, payload)
        if "error" in resp and resp["error"] is not None:
            err = resp["error"]
            msg = err.get("message") if isinstance(err, dict) else str(err)
            raise AppError(
                ErrorCode.TOOL_EXECUTION_ERROR,
                f"MCP {self._server.id} ({method}) 失败: {msg}",
                status_code=502,
                detail={"server_id": self._server.id, "method": method},
            )
        result = resp.get("result")
        return result if isinstance(result, dict) else {"value": result}

    async def _notify(self, method: str, params: dict[str, Any]) -> None:
        payload = {"jsonrpc": "2.0", "method": method, "params": params}
        with contextlib.suppress(Exception):
            async with asyncio.timeout(min(5.0, self._timeout)):
                if self._server.transport == "stdio":
                    await self._stdio_send(payload)
                elif self._server.transport == "sse":
                    if self._http is not None and self._sse_endpoint:
                        await self._http.post(
                            self._sse_endpoint,
                            json=payload,
                            headers=self._http_headers(),
                        )
                elif self._http is not None and self._server.url:
                    await self._http.post(
                        self._server.url,
                        json=payload,
                        headers=self._http_headers(),
                    )

    def _http_headers(self) -> dict[str, str]:
        headers = {
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
            "MCP-Protocol-Version": _MCP_PROTOCOL_VERSION,
        }
        headers.update(self._server.headers)
        if self._session_id:
            headers["Mcp-Session-Id"] = self._session_id
        return headers

    async def _streamable_http_rpc(self, rpc_id: int, payload: dict[str, Any]) -> dict[str, Any]:
        assert self._http is not None
        assert self._server.url is not None
        response = await self._http.post(
            self._server.url,
            json=payload,
            headers=self._http_headers(),
        )
        sid = response.headers.get("mcp-session-id")
        if sid:
            self._session_id = sid
        if response.status_code >= 400:
            raise AppError(
                ErrorCode.TOOL_EXECUTION_ERROR,
                f"MCP HTTP 返回状态码 {response.status_code}: {response.text[:300]}",
                status_code=502,
            )
        content_type = response.headers.get("content-type", "").lower()
        if "text/event-stream" in content_type:
            parsed = _extract_rpc_from_sse_text(response.text, rpc_id)
            if parsed is None:
                raise AppError(
                    ErrorCode.TOOL_EXECUTION_ERROR,
                    "MCP SSE 响应中未找到匹配的 JSON-RPC 结果",
                    status_code=502,
                )
            return parsed
        data = response.json()
        if not isinstance(data, dict):
            raise AppError(
                ErrorCode.TOOL_EXECUTION_ERROR,
                "MCP HTTP 响应不是合法的 JSON-RPC 对象",
                status_code=502,
            )
        return data

    async def _start_sse(self) -> None:
        if self._http is None:
            self._http = httpx.AsyncClient(timeout=self._timeout)
        assert self._server.url is not None
        self._sse_ready.clear()
        self._sse_task = asyncio.create_task(
            self._sse_reader_loop(self._server.url),
            name=f"mcp-sse-{self._server.id}",
        )
        try:
            await asyncio.wait_for(self._sse_ready.wait(), timeout=self._timeout)
        except TimeoutError as exc:
            raise AppError(
                ErrorCode.TOOL_EXECUTION_ERROR,
                f"MCP SSE 连接超时（未收到 endpoint 事件）: {self._server.id}",
                status_code=502,
            ) from exc
        if not self._sse_endpoint:
            raise AppError(
                ErrorCode.TOOL_EXECUTION_ERROR,
                f"MCP SSE 未返回有效的消息端点: {self._server.id}",
                status_code=502,
            )

    async def _sse_reader_loop(self, sse_url: str) -> None:
        assert self._http is not None
        headers = {"Accept": "text/event-stream", **self._server.headers}
        try:
            async with self._http.stream("GET", sse_url, headers=headers) as resp:
                resp.raise_for_status()
                event_name = "message"
                data_lines: list[str] = []
                async for line in resp.aiter_lines():
                    if line == "":
                        if data_lines:
                            data_str = "\n".join(data_lines)
                            self._handle_sse_event(sse_url, event_name, data_str)
                        event_name = "message"
                        data_lines = []
                        continue
                    if line.startswith("event:"):
                        event_name = line[6:].strip()
                    elif line.startswith("data:"):
                        data_lines.append(line[5:].strip())
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("mcp_sse_stream_error", server_id=self._server.id, error=str(exc))
        finally:
            self._sse_ready.set()

    def _handle_sse_event(self, base_url: str, event_name: str, data: str) -> None:
        if event_name == "endpoint":
            self._sse_endpoint = urljoin(base_url, data.strip())
            self._sse_ready.set()
            return
        with contextlib.suppress(json.JSONDecodeError):
            parsed = json.loads(data)
            if isinstance(parsed, dict) and isinstance(parsed.get("id"), int):
                fut = self._sse_pending.pop(parsed["id"], None)
                if fut is not None and not fut.done():
                    fut.set_result(parsed)

    async def _sse_rpc(self, rpc_id: int, payload: dict[str, Any]) -> dict[str, Any]:
        assert self._http is not None
        assert self._sse_endpoint is not None
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        self._sse_pending[rpc_id] = fut
        try:
            resp = await self._http.post(
                self._sse_endpoint,
                json=payload,
                headers=self._http_headers(),
            )
            if resp.status_code >= 400:
                raise AppError(
                    ErrorCode.TOOL_EXECUTION_ERROR,
                    f"MCP SSE POST 返回 {resp.status_code}: {resp.text[:300]}",
                    status_code=502,
                )
            # 某些实现会在 POST 响应体直接返回 JSON-RPC，否则通过 SSE 推送
            if resp.content and "application/json" in resp.headers.get("content-type", "").lower():
                with contextlib.suppress(Exception):
                    direct = resp.json()
                    if isinstance(direct, dict) and direct.get("id") == rpc_id:
                        self._sse_pending.pop(rpc_id, None)
                        return direct
            return await fut
        finally:
            self._sse_pending.pop(rpc_id, None)

    async def _start_stdio(self) -> None:
        command = (self._server.command or "").strip()
        executable = shutil.which(command) or command
        env = dict(os.environ)
        env.update(self._server.env)
        try:
            self._proc = await asyncio.create_subprocess_exec(
                executable,
                *self._server.args,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                cwd=self._server.cwd or None,
                env=env,
            )
        except FileNotFoundError as exc:
            raise AppError(
                ErrorCode.TOOL_EXECUTION_ERROR,
                f"找不到 stdio MCP 可执行文件: {command}",
                status_code=502,
            ) from exc
        except OSError as exc:
            raise AppError(
                ErrorCode.TOOL_EXECUTION_ERROR,
                f"启动 stdio MCP '{self._server.id}' 失败: {exc}",
                status_code=502,
            ) from exc

    async def _stdio_send(self, payload: dict[str, Any]) -> None:
        if self._proc is None or self._proc.stdin is None:
            raise AppError(ErrorCode.TOOL_EXECUTION_ERROR, "stdio MCP 进程未启动", status_code=502)
        line = (json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n").encode(
            "utf-8"
        )
        self._proc.stdin.write(line)
        await self._proc.stdin.drain()

    async def _stdio_rpc(self, rpc_id: int, payload: dict[str, Any]) -> dict[str, Any]:
        async with self._stdio_lock:
            if self._proc is None or self._proc.stdout is None:
                raise AppError(
                    ErrorCode.TOOL_EXECUTION_ERROR, "stdio MCP 进程未启动", status_code=502
                )
            await self._stdio_send(payload)
            while True:
                raw_line = await self._proc.stdout.readline()
                if not raw_line:
                    stderr_text = ""
                    if self._proc.stderr is not None:
                        with contextlib.suppress(Exception):
                            stderr_bytes = await asyncio.wait_for(
                                self._proc.stderr.read(2048), timeout=0.5
                            )
                            stderr_text = stderr_bytes.decode("utf-8", errors="replace").strip()
                    raise AppError(
                        ErrorCode.TOOL_EXECUTION_ERROR,
                        f"stdio MCP '{self._server.id}' 已提前退出"
                        + (f": {stderr_text}" if stderr_text else ""),
                        status_code=502,
                    )
                text = raw_line.decode("utf-8", errors="replace").strip()
                if not text:
                    continue
                try:
                    msg = json.loads(text)
                except json.JSONDecodeError:
                    continue
                if isinstance(msg, dict) and msg.get("id") == rpc_id:
                    return msg


def _extract_rpc_from_sse_text(text: str, rpc_id: int) -> dict[str, Any] | None:
    last_dict: dict[str, Any] | None = None
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line.startswith("data:"):
            continue
        payload = line[5:].strip()
        if not payload or payload == "[DONE]":
            continue
        with contextlib.suppress(json.JSONDecodeError):
            parsed = json.loads(payload)
            if isinstance(parsed, dict):
                if parsed.get("id") == rpc_id:
                    return parsed
                last_dict = parsed
    return last_dict


class McpToolAdapter:
    """将单个远端/本地 MCP 工具适配为 `ToolRegistry` 兼容的 Tool 实现。"""

    def __init__(
        self,
        *,
        registered_name: str,
        remote_tool: McpRemoteTool,
        session: McpClientSession,
    ) -> None:
        self.name = registered_name
        prefix = f"[MCP:{session.server.name}] "
        desc = remote_tool.description or remote_tool.name
        self.description = (prefix + desc)[:1024]
        self.parameters = remote_tool.input_schema
        self._remote_name = remote_tool.name
        self._session = session

    async def execute(self, arguments: dict[str, Any], context: ToolContext | None) -> Any:
        _ = context
        return await self._session.call_tool(self._remote_name, arguments)


async def probe_mcp_server(
    server: BotMcpServerSpec,
    settings: Settings,
    *,
    is_trusted_server_source: bool,
    owner_is_superuser: bool,
    http_client: httpx.AsyncClient | None = None,
) -> McpProbeOut:
    """探测 MCP Server：完成握手并列出所有可用工具及耗时。"""
    started = time.perf_counter()
    try:
        async with McpClientSession(
            server,
            settings,
            is_trusted_server_source=is_trusted_server_source,
            owner_is_superuser=owner_is_superuser,
            http_client=http_client,
        ) as session:
            remote_tools = await session.list_tools()
            used: set[str] = set()
            summaries = [
                McpToolSummaryOut(
                    name=tool.name,
                    registered_name=make_mcp_tool_name(server.id, tool.name, used),
                    description=tool.description,
                    input_schema=tool.input_schema,
                )
                for tool in remote_tools
            ]
            return McpProbeOut(
                ok=True,
                server_id=server.id,
                transport=server.transport,
                protocol_version=session.server_info.protocol_version,
                server_name=session.server_info.server_name,
                server_version=session.server_info.server_version,
                latency_ms=int((time.perf_counter() - started) * 1000),
                tools=summaries,
            )
    except AppError as exc:
        return McpProbeOut(
            ok=False,
            server_id=server.id,
            transport=server.transport,
            latency_ms=int((time.perf_counter() - started) * 1000),
            error=exc.message,
        )
    except Exception as exc:
        return McpProbeOut(
            ok=False,
            server_id=server.id,
            transport=server.transport,
            latency_ms=int((time.perf_counter() - started) * 1000),
            error=str(exc),
        )


__all__ = [
    "McpClientSession",
    "McpRemoteTool",
    "McpServerInfo",
    "McpToolAdapter",
    "make_mcp_tool_name",
    "probe_mcp_server",
    "validate_mcp_server_policy",
]
