"""网络拓扑快照服务。

数据源是进程内 ``ConnectionManager``：每条实时连接（WS 或 TCP）在注册时记录
传输类型、对端 IP/端口、连接时间；会话循环持续更新最后活动时间与事件计数。
本服务只做**只读聚合**，不改变连接状态。

局限（与实验环境一致）：连接表在进程内，多实例部署时每个实例只能看到自己的
连接；如需全局视图，需要把连接计数下沉到 Redis（与在线状态的演进路径一致）。
"""

from __future__ import annotations

import ipaddress
from collections import defaultdict
from datetime import UTC, datetime

from app.core.config import Settings
from app.modules.network.schemas import (
    IpScope,
    NetworkConnectionOut,
    NetworkHostOut,
    NetworkOverviewOut,
    NetworkServerOut,
)
from app.modules.realtime import Connection, ConnectionManager, get_connection_manager
from app.modules.users import User

#: 30 秒内有活动视为「活跃」连接，超出视为「空闲」
_ACTIVE_WINDOW_SECONDS = 30


def _to_datetime(timestamp: float) -> datetime:
    return datetime.fromtimestamp(timestamp, tz=UTC)


def _classify_ip(peer_ip: str | None) -> IpScope:
    """将对端 IP 分类为本机回环 / 内网 / 公网 / 未知（兼容 IPv4-mapped IPv6）。"""
    if not peer_ip:
        return "unknown"
    raw = peer_ip.strip()
    if raw.startswith("[") and raw.endswith("]"):
        raw = raw[1:-1]
    if "%" in raw:
        raw = raw.split("%", 1)[0]
    try:
        addr = ipaddress.ip_address(raw)
    except ValueError:
        return "unknown"
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    if addr.is_loopback:
        return "loopback"
    if addr.is_private or addr.is_link_local or addr.is_reserved:
        return "private"
    if addr.is_global:
        return "public"
    return "unknown"


def _connection_out(connection: Connection, *, now_ts: float) -> NetworkConnectionOut:
    connection.refresh_metrics()
    idle_seconds = max(0, int(now_ts - connection.last_seen_at))
    return NetworkConnectionOut(
        connection_id=connection.connection_id,
        user_id=connection.user_id,
        display_name=connection.display_name,
        transport=connection.transport_kind,
        peer_ip=connection.peer_ip,
        peer_port=connection.peer_port,
        ip_scope=_classify_ip(connection.peer_ip),
        connected_at=_to_datetime(connection.connected_at),
        last_seen_at=_to_datetime(connection.last_seen_at),
        idle_seconds=idle_seconds,
        events_in=connection.events_in,
        events_out=connection.events_out,
        events_in_per_sec=connection.events_in_rate(),
        events_out_per_sec=connection.events_out_rate(),
        queue_depth=connection.pending_sends,
        bytes_in=connection.bytes_in,
        bytes_out=connection.bytes_out,
    )


class NetworkOverviewService:
    def __init__(
        self,
        settings: Settings,
        *,
        started_at: datetime,
        manager: ConnectionManager | None = None,
    ) -> None:
        self._settings = settings
        self._started_at = started_at
        #: 默认读进程内全局连接表；测试可注入独立实例，避免用例间串场
        self._manager = manager or get_connection_manager()

    async def overview(self, *, viewer: User | None = None) -> NetworkOverviewOut:
        now = datetime.now(UTC)
        now_ts = now.timestamp()
        connections = list(self._manager.connections())
        # 普通用户仅可查看自身连接，避免泄露其他在线用户的真实 IP/端口与流量明细；
        # 管理员（is_superuser）或内部无 viewer 调用（单元测试）返回全站视图。
        is_privileged = viewer is None or bool(viewer.is_superuser)
        if viewer is not None and not is_privileged:
            connections = [conn for conn in connections if conn.user_id == viewer.id]
        items = [_connection_out(connection, now_ts=now_ts) for connection in connections]

        hosts: dict[str, NetworkHostOut] = {}
        grouped: dict[str, list[NetworkConnectionOut]] = defaultdict(list)
        for item in items:
            grouped[item.peer_ip or "unknown"].append(item)
        for peer_ip, group in grouped.items():
            users = sorted({item.user_id for item in group}, key=str)
            transports = sorted({item.transport for item in group})
            hosts[peer_ip] = NetworkHostOut(
                peer_ip=peer_ip,
                ip_scope=_classify_ip(None if peer_ip == "unknown" else peer_ip),
                connections=len(group),
                users=users,
                transports=transports,
                events_in_per_sec=round(sum(item.events_in_per_sec for item in group), 2),
                events_out_per_sec=round(sum(item.events_out_per_sec for item in group), 2),
                bytes_in=sum(item.bytes_in or 0 for item in group),
                bytes_out=sum(item.bytes_out or 0 for item in group),
                last_seen_at=max(item.last_seen_at for item in group),
            )

        active_count = sum(1 for item in items if item.idle_seconds <= _ACTIVE_WINDOW_SECONDS)
        idle_count = len(items) - active_count

        return NetworkOverviewOut(
            server=NetworkServerOut(
                name="RoboChat Server",
                version=self._settings.app_version,
                environment=self._settings.environment,
                started_at=self._started_at,
                uptime_seconds=max(0, int((now - self._started_at).total_seconds())),
                http_port=None,
                tcp_enabled=self._settings.tcp_enabled,
                tcp_host=self._settings.tcp_host if is_privileged else "",
                tcp_port=self._settings.tcp_port,
                tcp_tls=self._settings.tcp_tls_terminated,
            ),
            hosts=sorted(hosts.values(), key=lambda host: (-host.connections, host.peer_ip)),
            connections=sorted(items, key=lambda item: item.connected_at),
            total_connections=len(items),
            active_connections=active_count,
            idle_connections=idle_count,
            total_hosts=len(hosts),
            total_users=len({item.user_id for item in items}),
            ws_connections=sum(1 for item in items if item.transport == "ws"),
            tcp_connections=sum(1 for item in items if item.transport == "tcp"),
            events_in_per_sec=round(sum(item.events_in_per_sec for item in items), 2),
            events_out_per_sec=round(sum(item.events_out_per_sec for item in items), 2),
            total_bytes_in=sum(item.bytes_in or 0 for item in items),
            total_bytes_out=sum(item.bytes_out or 0 for item in items),
            viewer_scope="global" if is_privileged else "self",
            generated_at=now,
        )


__all__ = ["NetworkOverviewService"]
