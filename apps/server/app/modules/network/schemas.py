"""网络可视化数据结构（M4-VIZ / 实验要求「主机—服务器连接状况可视化」）。"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

IpScope = Literal["loopback", "private", "public", "unknown"]
ViewerScope = Literal["global", "self"]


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
    ip_scope: IpScope = Field(default="unknown", description="对端 IP 网络区域（本机/内网/公网）")
    connected_at: datetime
    last_seen_at: datetime
    idle_seconds: int = Field(default=0, ge=0, description="距上次活动的空闲秒数")
    events_in: int = Field(ge=0)
    events_out: int = Field(ge=0)
    events_in_per_sec: float = Field(default=0.0, ge=0.0, description="近 10 秒平均入站事件速率")
    events_out_per_sec: float = Field(default=0.0, ge=0.0, description="近 10 秒平均出站事件速率")
    queue_depth: int = Field(default=0, ge=0, description="发送锁等待队列深度")
    bytes_in: int | None = Field(default=None, description="入站字节数")
    bytes_out: int | None = Field(default=None, description="出站字节数")


class NetworkHostOut(BaseModel):
    """按主机（客户端 IP）聚合的连接状况。"""

    peer_ip: str
    ip_scope: IpScope = Field(default="unknown", description="主机网络区域分类")
    connections: int = Field(ge=1)
    users: list[uuid.UUID]
    transports: list[Literal["ws", "tcp"]]
    events_in_per_sec: float = Field(default=0.0, ge=0.0)
    events_out_per_sec: float = Field(default=0.0, ge=0.0)
    bytes_in: int = Field(default=0, ge=0)
    bytes_out: int = Field(default=0, ge=0)
    last_seen_at: datetime


class NetworkOverviewOut(BaseModel):
    """网络拓扑快照：服务器节点 + 主机聚合 + 连接明细。"""

    server: NetworkServerOut
    hosts: list[NetworkHostOut]
    connections: list[NetworkConnectionOut]
    total_connections: int = Field(ge=0)
    active_connections: int = Field(default=0, ge=0, description="30 秒内有活动的连接数")
    idle_connections: int = Field(default=0, ge=0, description="超过 30 秒未活动的空闲连接数")
    total_hosts: int = Field(ge=0)
    total_users: int = Field(ge=0)
    ws_connections: int = Field(ge=0)
    tcp_connections: int = Field(ge=0)
    events_in_per_sec: float = Field(default=0.0, ge=0.0)
    events_out_per_sec: float = Field(default=0.0, ge=0.0)
    total_bytes_in: int = Field(default=0, ge=0)
    total_bytes_out: int = Field(default=0, ge=0)
    viewer_scope: ViewerScope = Field(
        default="global", description="视角范围：global（管理员全站）/ self（普通用户隐私隔离）"
    )
    generated_at: datetime


__all__ = [
    "IpScope",
    "NetworkConnectionOut",
    "NetworkHostOut",
    "NetworkOverviewOut",
    "NetworkServerOut",
    "ViewerScope",
]
