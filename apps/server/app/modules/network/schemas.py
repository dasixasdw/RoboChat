"""网络可视化数据结构（M4-VIZ / 实验要求「主机—服务器连接状况可视化」）。"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class NetworkServerOut(BaseModel):
    """服务端节点信息（HTTP + TCP 监听与运行时长）。"""

    name: str
    version: str
    environment: str
    started_at: datetime
    uptime_seconds: int = Field(ge=0)
    http_port: int | None = Field(default=None, description="HTTP API 端口（未知时为空）")
    tcp_enabled: bool
    tcp_host: str
    tcp_port: int
    tcp_tls: bool = Field(
        default=False, description="TCP 是否由 TLS 终结层（sidecar/Caddy）对外提供"
    )


class NetworkConnectionOut(BaseModel):
    """一条实时连接（WS 或 TCP）。"""

    connection_id: str
    user_id: uuid.UUID
    display_name: str | None = None
    transport: Literal["ws", "tcp"]
    peer_ip: str | None = None
    peer_port: int | None = None
    connected_at: datetime
    last_seen_at: datetime
    events_in: int = Field(ge=0)
    events_out: int = Field(ge=0)
    bytes_in: int | None = Field(default=None, description="入站字节数（TCP 可统计，WS 为空）")
    bytes_out: int | None = Field(default=None, description="出站字节数（TCP 可统计，WS 为空）")


class NetworkHostOut(BaseModel):
    """按主机（客户端 IP）聚合的连接状况。"""

    peer_ip: str
    connections: int = Field(ge=1)
    users: list[uuid.UUID]
    transports: list[Literal["ws", "tcp"]]
    last_seen_at: datetime


class NetworkOverviewOut(BaseModel):
    """网络拓扑快照：服务器节点 + 主机聚合 + 连接明细。"""

    server: NetworkServerOut
    hosts: list[NetworkHostOut]
    connections: list[NetworkConnectionOut]
    total_connections: int = Field(ge=0)
    total_hosts: int = Field(ge=0)
    total_users: int = Field(ge=0)
    ws_connections: int = Field(ge=0)
    tcp_connections: int = Field(ge=0)
    generated_at: datetime


__all__ = [
    "NetworkConnectionOut",
    "NetworkHostOut",
    "NetworkOverviewOut",
    "NetworkServerOut",
]
