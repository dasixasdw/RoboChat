"""Bot 本地扩展装载器与 MCP 运行时单元测试。"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import httpx
import pytest

from app.core.config import Settings
from app.core.errors import AppError
from app.modules.extensions import (
    BotMcpServerSpec,
    McpClientSession,
    McpToolAdapter,
    make_mcp_tool_name,
    parse_mcp_json,
    parse_skill_markdown,
    probe_mcp_server,
    resolve_bot_extensions,
    scan_extensions_dir,
    validate_mcp_server_policy,
)


def test_parse_skill_markdown_with_frontmatter() -> None:
    md = """---
name: Code Reviewer
description: 审查 PR 代码安全与可读性
tags: [review, security]
---

# 审查清单
1. 检查边界条件
2. 检查敏感信息泄漏
"""
    spec = parse_skill_markdown(md, fallback_id="fallback", source="server")
    assert spec.id == "Code-Reviewer"
    assert spec.name == "Code Reviewer"
    assert spec.description == "审查 PR 代码安全与可读性"
    assert spec.tags == ["review", "security"]
    assert "检查边界条件" in spec.content
    assert spec.source == "server"


def test_parse_mcp_json_supports_claude_and_array_formats() -> None:
    claude_style = {
        "mcpServers": {
            "docs": {
                "url": "http://127.0.0.1:9000/mcp",
                "headers": {"Authorization": "Bearer tok"},
            },
            "fs": {
                "command": "npx",
                "args": ["-y", "@modelcontextprotocol/server-filesystem", "."],
            },
        }
    }
    servers, warnings = parse_mcp_json(claude_style, source="local")
    assert warnings == []
    assert len(servers) == 2
    by_id = {srv.id: srv for srv in servers}
    assert by_id["docs"].transport == "streamable_http"
    assert by_id["docs"].headers == {"Authorization": "Bearer tok"}
    assert by_id["fs"].transport == "stdio"
    assert by_id["fs"].command == "npx"
    assert by_id["fs"].args == ["-y", "@modelcontextprotocol/server-filesystem", "."]


def test_scan_extensions_dir_and_resolve(tmp_path: Path) -> None:
    # 1. Standalone skill
    skill_dir = tmp_path / "skills" / "sql-helper"
    skill_dir.mkdir(parents=True)
    (skill_dir / "SKILL.md").write_text(
        "---\nname: SQL Helper\ndescription: 编写安全参数化 SQL\n---\n始终使用绑定参数。",
        encoding="utf-8",
    )

    # 2. Standalone mcp.json
    (tmp_path / "mcp.json").write_text(
        json.dumps(
            {
                "mcpServers": {
                    "weather": {
                        "url": "http://127.0.0.1:8787/mcp",
                        "transport": "streamable_http",
                    }
                }
            }
        ),
        encoding="utf-8",
    )

    # 3. Plugin bundle with nested skill + mcp.json
    plugin_dir = tmp_path / "plugins" / "ops-kit"
    (plugin_dir / "skills" / "incident").mkdir(parents=True)
    (plugin_dir / "plugin.json").write_text(
        json.dumps(
            {
                "id": "ops-kit",
                "name": "Ops Kit",
                "version": "1.2.0",
                "description": "运维排障插件",
                "prompt_append": "回复时附带排查步骤编号。",
                "recommended_tools": ["get_current_time"],
            }
        ),
        encoding="utf-8",
    )
    (plugin_dir / "skills" / "incident" / "SKILL.md").write_text(
        "---\nname: Incident Triage\n---\n优先确认影响范围与回滚方案。",
        encoding="utf-8",
    )
    (plugin_dir / "mcp.json").write_text(
        json.dumps({"mcpServers": {"metrics": {"url": "http://127.0.0.1:9100/mcp"}}}),
        encoding="utf-8",
    )

    snapshot = scan_extensions_dir(tmp_path)
    assert snapshot.directory_exists is True
    assert snapshot.warnings == []
    assert [s.id for s in snapshot.skills] == [
        "SQL-Helper",
        "find-skills",
        "summarize-context",
    ]
    assert [m.id for m in snapshot.mcp_servers] == ["weather"]
    assert len(snapshot.plugins) == 1
    assert snapshot.plugins[0].id == "ops-kit"
    assert len(snapshot.plugins[0].skills) == 1
    assert len(snapshot.plugins[0].mcp_servers) == 1

    resolved = resolve_bot_extensions(
        {
            "server_plugins": ["ops-kit"],
            "server_skills": ["SQL-Helper"],
            "server_mcp_servers": ["weather"],
            "local_skills": [
                {
                    "id": "local-style",
                    "name": "简洁风格",
                    "content": "控制在 3 句话以内。",
                    "enabled": True,
                }
            ],
        },
        snapshot,
    )
    assert "回复时附带排查步骤编号。" in resolved.prompt_appendix
    assert "优先确认影响范围与回滚方案。" in resolved.prompt_appendix
    assert "始终使用绑定参数。" in resolved.prompt_appendix
    assert "控制在 3 句话以内。" in resolved.prompt_appendix
    assert resolved.extra_builtin_tools == ["get_current_time"]
    assert [srv.id for srv, _ in resolved.mcp_servers] == ["metrics", "weather"]
    assert all(trusted for _, trusted in resolved.mcp_servers)


def test_validate_mcp_policy_blocks_disallowed_command_and_non_admin_stdio() -> None:
    settings = Settings(
        environment="test",
        bot_mcp_stdio_enabled=True,
        bot_mcp_allow_user_stdio=False,
        bot_mcp_stdio_allowlist=["npx", "python"],
    )
    srv = BotMcpServerSpec(id="sh", name="Shell", transport="stdio", command="bash", args=["-c"])
    with pytest.raises(AppError) as exc:
        validate_mcp_server_policy(
            srv, settings, is_trusted_server_source=True, owner_is_superuser=True
        )
    assert exc.value.status_code == 403

    py_srv = BotMcpServerSpec(id="py", name="Py", transport="stdio", command="python", args=[])
    # Non-superuser inline stdio blocked when bot_mcp_allow_user_stdio=False
    with pytest.raises(AppError) as exc2:
        validate_mcp_server_policy(
            py_srv, settings, is_trusted_server_source=False, owner_is_superuser=False
        )
    assert exc2.value.status_code == 403

    # Trusted server catalog allowed
    validate_mcp_server_policy(
        py_srv, settings, is_trusted_server_source=True, owner_is_superuser=False
    )


def test_make_mcp_tool_name_deduplicates_and_respects_64_char_limit() -> None:
    used: set[str] = set()
    first = make_mcp_tool_name("very-long-server-identifier-name", "a" * 80, used)
    second = make_mcp_tool_name("very-long-server-identifier-name", "a" * 80, used)
    assert len(first) <= 64
    assert len(second) <= 64
    assert first != second
    assert first.startswith("mcp__")


@pytest.mark.asyncio
async def test_streamable_http_mcp_probe_and_call() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        body: dict[str, Any] = json.loads(request.content.decode("utf-8"))
        method = body.get("method")
        rpc_id = body.get("id")
        if method == "initialize":
            return httpx.Response(
                200,
                headers={"Mcp-Session-Id": "sess-123"},
                json={
                    "jsonrpc": "2.0",
                    "id": rpc_id,
                    "result": {
                        "protocolVersion": "2024-11-05",
                        "serverInfo": {"name": "mock-http-mcp", "version": "1.0.0"},
                    },
                },
            )
        if method == "notifications/initialized":
            assert request.headers.get("mcp-session-id") == "sess-123"
            return httpx.Response(202)
        if method == "tools/list":
            return httpx.Response(
                200,
                json={
                    "jsonrpc": "2.0",
                    "id": rpc_id,
                    "result": {
                        "tools": [
                            {
                                "name": "ping_host",
                                "description": "探测主机延迟",
                                "inputSchema": {
                                    "type": "object",
                                    "properties": {"host": {"type": "string"}},
                                    "required": ["host"],
                                },
                            }
                        ]
                    },
                },
            )
        if method == "tools/call":
            args = body["params"]["arguments"]
            return httpx.Response(
                200,
                json={
                    "jsonrpc": "2.0",
                    "id": rpc_id,
                    "result": {
                        "content": [{"type": "text", "text": f"pong {args['host']}"}],
                    },
                },
            )
        return httpx.Response(404)

    settings = Settings(environment="test")
    srv = BotMcpServerSpec(
        id="netops",
        name="NetOps",
        transport="streamable_http",
        url="http://127.0.0.1:9999/mcp",
    )
    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as client:
        probe = await probe_mcp_server(
            srv,
            settings,
            is_trusted_server_source=False,
            owner_is_superuser=False,
            http_client=client,
        )
        assert probe.ok is True
        assert probe.server_name == "mock-http-mcp"
        assert len(probe.tools) == 1
        assert probe.tools[0].registered_name == "mcp__netops__ping_host"

        async with McpClientSession(srv, settings, http_client=client) as session:
            tools = await session.list_tools()
            adapter = McpToolAdapter(
                registered_name="mcp__netops__ping_host",
                remote_tool=tools[0],
                session=session,
            )
            out = await adapter.execute({"host": "1.1.1.1"}, None)
            assert out["output"] == "pong 1.1.1.1"


@pytest.mark.asyncio
async def test_stdio_mcp_probe_and_call(tmp_path: Path) -> None:
    server_script = tmp_path / "echo_mcp.py"
    server_script.write_text(
        """import json, sys
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    msg = json.loads(line)
    method = msg.get("method")
    rpc_id = msg.get("id")
    if rpc_id is None:
        continue
    if method == "initialize":
        result = {
            "protocolVersion": "2024-11-05",
            "serverInfo": {"name": "py-stdio-mcp", "version": "0.1"},
        }
        resp = {"jsonrpc": "2.0", "id": rpc_id, "result": result}
    elif method == "tools/list":
        tool = {
            "name": "reverse",
            "description": "反转字符串",
            "inputSchema": {
                "type": "object",
                "properties": {"text": {"type": "string"}},
                "required": ["text"],
            },
        }
        resp = {"jsonrpc": "2.0", "id": rpc_id, "result": {"tools": [tool]}}
    elif method == "tools/call":
        text = msg["params"]["arguments"]["text"]
        res = {"content": [{"type": "text", "text": text[::-1]}]}
        resp = {"jsonrpc": "2.0", "id": rpc_id, "result": res}
    else:
        resp = {"jsonrpc": "2.0", "id": rpc_id, "error": {"code": -32601, "message": "unknown"}}
    sys.stdout.write(json.dumps(resp) + "\\n")
    sys.stdout.flush()
""",
        encoding="utf-8",
    )

    py_name = Path(sys.executable).name
    settings = Settings(
        environment="test",
        bot_mcp_stdio_enabled=True,
        bot_mcp_stdio_allowlist=[py_name, "python", "python3"],
    )
    srv = BotMcpServerSpec(
        id="localpy",
        name="LocalPy",
        transport="stdio",
        command=sys.executable,
        args=[str(server_script)],
    )
    probe = await probe_mcp_server(
        srv,
        settings,
        is_trusted_server_source=True,
        owner_is_superuser=True,
    )
    assert probe.ok is True
    assert probe.server_name == "py-stdio-mcp"
    assert [t.name for t in probe.tools] == ["reverse"]

    async with McpClientSession(
        srv, settings, is_trusted_server_source=True, owner_is_superuser=True
    ) as session:
        res = await session.call_tool("reverse", {"text": "RoboChat"})
        assert res["output"] == "tahCoboR"


@pytest.mark.asyncio
async def test_find_skills_and_summarize_conversation_tools() -> None:
    import uuid

    from app.modules.ai.schemas import AIMessage
    from app.modules.ai.tools import (
        FindSkillsTool,
        SummarizeConversationTool,
        ToolContext,
    )
    from app.modules.ai.worker import _detect_slash_command_boost

    class _FakeConversation:
        async def recent_messages(self, *, limit: int = 20) -> list[AIMessage]:
            _ = limit
            return [
                AIMessage(role="user", content="[Alice]: 我们今晚 8 点发布 v1.1.7"),
                AIMessage(role="user", content="[wyh]: 我负责验证群聊总结功能"),
                AIMessage(role="assistant", content="收到，我会汇总大家的发言"),
            ]

    ctx = ToolContext(
        conversation_id=uuid.uuid4(),
        run_id=uuid.uuid4(),
        actor_type="bot",
        conversation=_FakeConversation(),
    )

    summary_res = await SummarizeConversationTool().execute({"limit": 30}, ctx)
    assert summary_res["count"] == 3
    assert summary_res["speakers"] == ["Alice", "wyh"]
    assert "覆盖以上所有群成员" in summary_res["instruction"]

    find_res = await FindSkillsTool().execute({"query": "summarize"}, ctx)
    assert any(t["name"] == "summarize_conversation" for t in find_res["builtin_tools"])

    tools, prompt = _detect_slash_command_boost(
        [{"role": "user", "content": "[Alice]: /summarize @DeepSeek"}]
    )
    assert "summarize_conversation" in tools
    assert "所有人的近期发言" in prompt

    skill_tools, _ = _detect_slash_command_boost([{"role": "user", "content": "/find-skills"}])
    assert skill_tools == ["find_skills"]
