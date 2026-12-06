"""pytest 共享夹具。

测试数据库使用 SQLite 内存库（模型已做跨方言处理），因此本地无需 Docker 即可跑
完整认证链路；PG 专属部分（迁移、JSONB、部分索引）由 CI 的 postgres service 覆盖。
"""

from __future__ import annotations

import shutil
import tempfile
import uuid
from collections.abc import AsyncIterator, Iterator
from pathlib import Path
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from app.core.config import Settings
from app.core.db import get_engine
from app.main import create_app
from app.models import Base

API_PREFIX = "/api/v1"


@pytest.fixture
def storage_root() -> Iterator[Path]:
    """每个测试独立的密文存储目录。

    不使用 pytest 的 `tmp_path`：它按 0o700 创建目录，在 Windows 受限令牌下
    会变成"自己也无权列出"的目录（WinError 5），故这里用默认权限自建临时目录。
    """
    root = Path(tempfile.gettempdir()) / f"robochat-files-{uuid.uuid4().hex}"
    root.mkdir()
    try:
        yield root
    finally:
        shutil.rmtree(root, ignore_errors=True)


@pytest.fixture(autouse=True)
def _isolate_settings_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """隔离 CI/本地注入的配置环境变量。

    CI 的 job 级 env（DATABASE_URL / JWT_SECRET / REDIS_URL 等）会被 pydantic-settings
    读取，导致负向测试（如"生产环境必须显式配置密钥"）行为不确定；这里统一清除，
    保证测试结果只依赖显式传入的 Settings 参数。
    """
    for field_name in Settings.model_fields:
        monkeypatch.delenv(field_name.upper(), raising=False)


@pytest.fixture
def test_settings(storage_root: Path) -> Settings:
    return Settings(
        _env_file=None,
        environment="test",
        log_json=False,
        database_url="sqlite+aiosqlite:///:memory:",
        redis_url=None,
        jwt_secret="test-secret-0123456789-0123456789-abcdef",
        single_device_login=True,
        # 限流默认关闭：避免用例间相互影响；限流本身由专用用例覆盖
        rate_limit_enabled=False,
        # 旧集成测试手工建表前不启动后台 Worker；AI Worker 用例自行启动。
        ai_worker_enabled=False,
        ai_worker_poll_seconds=0.01,
        # 默认不启 TCP 监听，避免并行/多 app 用例抢端口；TCP 用例单独开启
        tcp_enabled=False,
        access_token_ttl_minutes=15,
        # 每个测试用独立存储目录，避免密文缓存串场
        files_storage_root=str(storage_root),
        # Bot 密钥托管主密钥（32 字节的 base64，仅测试用固定值）
        bot_master_key="AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
    )


@pytest_asyncio.fixture
async def app(test_settings: Settings) -> AsyncIterator[Any]:
    application = create_app(test_settings)
    async with application.router.lifespan_context(application):
        engine = get_engine()
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        yield application


@pytest_asyncio.fixture
async def client(app: Any) -> AsyncIterator[AsyncClient]:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as http_client:
        yield http_client


@pytest_asyncio.fixture
async def registered_user(client: AsyncClient) -> dict[str, Any]:
    """注册一个用户并返回 {user, tokens, headers}。"""
    response = await client.post(
        f"{API_PREFIX}/auth/register",
        json={"username": "alice", "password": "password123"},
    )
    assert response.status_code == 201, response.text
    payload: dict[str, Any] = response.json()
    access_token = payload["tokens"]["access_token"]
    payload["headers"] = {"Authorization": f"Bearer {access_token}"}
    return payload
