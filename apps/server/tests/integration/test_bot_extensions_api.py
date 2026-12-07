"""Bot 扩展目录热重载、Bot 扩展配置校验与 MCP 探测 API 集成测试。"""

from __future__ import annotations

import base64
import json
import sys
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import Settings
from app.main import create_app


async def _register_and_headers(client: AsyncClient, username: str) -> dict[str, str]:
    resp = await client.post(
        "/api/v1/auth/register",
        json={"username": username, "password": "Password123!", "display_name": username},
    )
    assert resp.status_code == 201, resp.text
    token = resp.json()["tokens"]["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_extensions_catalog_hot_reload_and_bot_save(tmp_path: Path) -> None:
    ext_dir = tmp_path / "extensions"
    (ext_dir / "skills" / "triage").mkdir(parents=True)
    (ext_dir / "skills" / "triage" / "SKILL.md").write_text(
        "---\nname: Bug Triage\ndescription: 快速定位缺陷\n---\n请先复现再定位根因。",
        encoding="utf-8",
    )

    py_script = tmp_path / "mini_mcp.py"
    py_script.write_text(
        """import json, sys
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    msg = json.loads(line)
    if msg.get("id") is None:
        continue
    m = msg.get("method")
    if m == "initialize":
        res = {
            "protocolVersion": "2024-11-05",
            "serverInfo": {"name": "demo-mcp", "version": "1.0"},
        }
    elif m == "tools/list":
        tool = {
            "name": "hello",
            "description": "say hi",
            "inputSchema": {"type": "object", "properties": {}},
        }
        res = {"tools": [tool]}
    else:
        res = {"content": [{"type": "text", "text": "hi"}]}
    sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": res}) + "\\n")
    sys.stdout.flush()
""",
        encoding="utf-8",
    )
    (ext_dir / "mcp.json").write_text(
        json.dumps(
            {
                "mcpServers": {
                    "demo": {
                        "command": sys.executable,
                        "args": [str(py_script)],
                    }
                }
            }
        ),
        encoding="utf-8",
    )

    db_path = tmp_path / "ext_test.db"
    settings = Settings(
        environment="test",
        database_url=f"sqlite+aiosqlite:///{db_path.as_posix()}",
        auto_create_tables=True,
        redis_url=None,
        files_storage_root=str(tmp_path / "storage"),
        bot_master_key=base64.b64encode(b"k" * 32).decode("ascii"),
        bot_extensions_dir=str(ext_dir),
        bot_mcp_stdio_enabled=True,
        bot_mcp_stdio_allowlist=[Path(sys.executable).name, "python", "python3"],
        ai_worker_enabled=False,
        tcp_enabled=False,
        rate_limit_enabled=False,
        root_seed_enabled=False,
    )
    app = create_app(settings)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _register_and_headers(client, "extuser")

            # 1. 查询目录
            cat_resp = await client.get("/api/v1/bots/extensions/catalog", headers=headers)
            assert cat_resp.status_code == 200, cat_resp.text
            cat = cat_resp.json()
            assert cat["directory_exists"] is True
            assert [s["id"] for s in cat["skills"]] == [
                "Bug-Triage",
                "find-skills",
                "summarize-context",
            ]
            assert [m["id"] for m in cat["mcp_servers"]] == ["demo"]
            assert len(cat["builtin_tools"]) >= 5

            # 2. 动态新增插件后热重载
            plugin_dir = ext_dir / "plugins" / "qa-pack"
            plugin_dir.mkdir(parents=True)
            (plugin_dir / "plugin.json").write_text(
                json.dumps({"id": "qa-pack", "name": "QA Pack", "version": "1.0.0"}),
                encoding="utf-8",
            )
            reload_resp = await client.post("/api/v1/bots/extensions/reload", headers=headers)
            assert reload_resp.status_code == 200, reload_resp.text
            assert [p["id"] for p in reload_resp.json()["plugins"]] == ["qa-pack"]

            # 3. 探测服务端目录里的 stdio MCP
            probe_resp = await client.post(
                "/api/v1/bots/extensions/mcp/probe",
                headers=headers,
                json={"server_id": "demo"},
            )
            assert probe_resp.status_code == 200, probe_resp.text
            probe = probe_resp.json()
            assert probe["ok"] is True
            assert probe["server_name"] == "demo-mcp"
            assert [t["name"] for t in probe["tools"]] == ["hello"]

            # 4. 创建 Bot 并挂载扩展
            bot_resp = await client.post(
                "/api/v1/bots",
                headers=headers,
                json={
                    "name": "扩展测试 Bot",
                    "enabled": True,
                    "tools": ["calculator"],
                    "params": {
                        "temperature": 0.4,
                        "extensions": {
                            "server_plugins": ["qa-pack"],
                            "server_skills": ["Bug-Triage"],
                            "server_mcp_servers": ["demo"],
                            "local_skills": [
                                {
                                    "id": "my-skill",
                                    "name": "我的规范",
                                    "content": "用中文分点作答。",
                                }
                            ],
                        },
                    },
                },
            )
            assert bot_resp.status_code == 201, bot_resp.text
            bot = bot_resp.json()
            assert bot["tools"] == ["calculator"]
            assert bot["params"]["extensions"]["server_plugins"] == ["qa-pack"]
            assert bot["params"]["extensions"]["local_skills"][0]["id"] == "my-skill"

            # 5. 非法扩展配置返回 422
            bad_resp = await client.patch(
                f"/api/v1/bots/{bot['id']}",
                headers=headers,
                json={"params": {"extensions": {"local_mcp_servers": [{"id": ""}]}}},
            )
            assert bad_resp.status_code == 422


@pytest.mark.asyncio
async def test_create_bot_without_master_key_returns_503_with_cors(tmp_path: Path) -> None:
    db_path = tmp_path / "no_master_key.db"
    settings = Settings(
        environment="test",
        database_url=f"sqlite+aiosqlite:///{db_path.as_posix()}",
        auto_create_tables=True,
        redis_url=None,
        files_storage_root=str(tmp_path / "storage"),
        bot_master_key=None,
        ai_worker_enabled=False,
        tcp_enabled=False,
        rate_limit_enabled=False,
        root_seed_enabled=False,
    )
    app = create_app(settings)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            headers = await _register_and_headers(client, "nomaster")
            headers["Origin"] = "http://tauri.localhost"

            resp = await client.post(
                "/api/v1/bots",
                headers=headers,
                json={"name": "测试Bot", "enabled": True},
            )
            assert resp.status_code == 503, resp.text
            assert resp.headers.get("access-control-allow-origin") == "http://tauri.localhost"
            assert "BOT_MASTER_KEY" in resp.json()["message"]
