"""网络拓扑快照聚合（M4-VIZ）单元测试。"""

from __future__ import annotations

import time
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from app.core.config import Settings
from app.modules.network.service import NetworkOverviewService
from app.modules.realtime import Connection, ConnectionManager


class _CountingTransport:
    """TCP 传输：有字节计数。"""

    def __init__(self) -> None:
        self.bytes_in = 0
        self.bytes_out = 0

    async def send_json(self, payload: dict[str, object]) -> None:
        self.bytes_out += 10


class _PlainTransport:
    """WS 传输：底层拿不到字节数。"""

    async def send_json(self, payload: dict[str, object]) -> None:
        return None


@pytest.fixture
def manager() -> ConnectionManager:
    """独立连接表：不依赖进程内全局实例，避免与其它用例串场。"""
    return ConnectionManager()


@pytest.mark.asyncio
async def test_overview_aggregates_hosts_and_transports(manager: ConnectionManager) -> None:
    settings = Settings(
        _env_file=None,
        environment="test",
        database_url="sqlite+aiosqlite:///:memory:",
        redis_url=None,
        jwt_secret="test-secret-0123456789-0123456789-abcdef",
        tcp_port=8001,
    )
    user_a, user_b = uuid.uuid4(), uuid.uuid4()
    first = Connection(
        transport=_CountingTransport(),
        user_id=user_a,
        transport_kind="tcp",
        peer_ip="10.0.0.5",
        peer_port=51234,
        display_name="alice",
    )
    second = Connection(
        transport=_PlainTransport(),
        user_id=user_b,
        transport_kind="ws",
        peer_ip="10.0.0.5",
        peer_port=51235,
        display_name="bob",
    )
    third = Connection(
        transport=_CountingTransport(),
        user_id=user_b,
        transport_kind="tcp",
        peer_ip="10.0.0.9",
        peer_port=51236,
    )
    for connection in (first, second, third):
        assert manager.register(connection)

    started_at = datetime.now(UTC) - timedelta(seconds=42)
    overview = await NetworkOverviewService(
        settings, started_at=started_at, manager=manager
    ).overview()

    assert overview.total_connections == 3
    assert overview.total_hosts == 2
    assert overview.total_users == 2
    assert overview.tcp_connections == 2
    assert overview.ws_connections == 1
    assert overview.server.tcp_port == 8001
    assert overview.server.uptime_seconds >= 40

    hosts = {host.peer_ip: host for host in overview.hosts}
    assert hosts["10.0.0.5"].connections == 2
    assert hosts["10.0.0.5"].ip_scope == "private"
    assert hosts["10.0.0.5"].transports == ["tcp", "ws"]
    assert hosts["10.0.0.9"].users == [user_b]
    assert overview.active_connections == 3
    assert overview.idle_connections == 0
    assert overview.viewer_scope == "global"

    # 连接明细带元数据与计数
    by_id = {item.connection_id: item for item in overview.connections}
    assert by_id[first.connection_id].transport == "tcp"
    assert by_id[first.connection_id].ip_scope == "private"
    assert by_id[first.connection_id].queue_depth == 0
    assert by_id[first.connection_id].bytes_in is not None
    assert by_id[second.connection_id].bytes_in is None  # 测试假对象无字节统计


@pytest.mark.asyncio
async def test_overview_counts_events_and_last_seen(manager: ConnectionManager) -> None:
    settings = Settings(
        _env_file=None,
        environment="test",
        database_url="sqlite+aiosqlite:///:memory:",
        redis_url=None,
        jwt_secret="test-secret-0123456789-0123456789-abcdef",
    )
    connection = Connection(
        transport=_CountingTransport(), user_id=uuid.uuid4(), transport_kind="tcp", peer_ip="::1"
    )
    manager.register(connection)
    before = time.time()
    connection.record_inbound()
    await connection.send_json({"type": "pong"})

    overview = await NetworkOverviewService(
        settings, started_at=datetime.now(UTC), manager=manager
    ).overview()
    item = overview.connections[0]
    assert item.events_in == 1
    assert item.events_out == 1
    assert item.events_in_per_sec > 0
    assert item.events_out_per_sec > 0
    assert item.ip_scope == "loopback"
    assert item.last_seen_at.timestamp() >= before
    assert overview.events_in_per_sec > 0
    assert overview.events_out_per_sec > 0
