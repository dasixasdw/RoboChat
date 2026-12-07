"""WS 连接注册表。

M0：单实例内存注册表（一个用户可能有多个连接，单端登录时通常只有一个）。
M1+：接入 Redis 后，跨实例投递通过 pub/sub 完成，本接口保持不变。
"""

from __future__ import annotations

import asyncio
import contextlib
import time
import uuid
from collections import deque
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

import structlog

from app.modules.realtime.protocol import WS_CLOSE_AUTH_FAILED, WS_CLOSE_SLOW_CONSUMER
from app.modules.realtime.transport import JsonSender

logger = structlog.get_logger(__name__)


@dataclass(eq=False)
class Connection:
    #: 传输实现：WebSocket 或自定义 TCP（只需实现 send_json）
    transport: JsonSender
    user_id: uuid.UUID
    session_id: uuid.UUID | None = None
    connection_id: str = field(default_factory=lambda: uuid.uuid4().hex)
    #: 各会话最近一次 typing.start 的时间戳（monotonic），用于限流；不落库
    typing_marks: dict[uuid.UUID, float] = field(default_factory=dict, repr=False)
    #: 入站事件时间戳（monotonic），用于 WS 频率限流（M3-OPS-5）
    event_marks: deque[float] = field(default_factory=deque, repr=False)
    #: 滑动窗口（10 秒）入/出站事件时间戳，用于实时吞吐速率遥测
    _in_rate_marks: deque[float] = field(default_factory=deque, repr=False)
    _out_rate_marks: deque[float] = field(default_factory=deque, repr=False)
    #: 当前正在等待发送锁的协程数量（实时发送队列深度）
    pending_sends: int = 0
    #: 单条发送超时；超时的慢消费者会被断开，避免阻塞广播
    send_timeout_seconds: float = 5.0
    # ---------------- 网络可视化元数据（M4-VIZ） ----------------
    #: 传输类型：ws / tcp
    transport_kind: str = "ws"
    peer_ip: str | None = None
    peer_port: int | None = None
    display_name: str | None = None
    connected_at: float = field(default_factory=time.time)
    last_seen_at: float = field(default_factory=time.time)
    events_in: int = 0
    events_out: int = 0
    #: 字节计数（只有 TCP 传输能精确统计；WS 为 None）
    bytes_in: int | None = None
    bytes_out: int | None = None
    _send_lock: asyncio.Lock = field(default_factory=asyncio.Lock, repr=False)

    async def send_json(self, payload: dict[str, Any]) -> None:
        """串行化同一连接的写操作（WebSocket 不支持并发写）。"""
        self.pending_sends += 1
        try:
            async with self._send_lock:
                await asyncio.wait_for(
                    self.transport.send_json(payload), timeout=self.send_timeout_seconds
                )
        finally:
            self.pending_sends = max(0, self.pending_sends - 1)
        self.events_out += 1
        self._record_rate_mark(self._out_rate_marks)
        self.last_seen_at = time.time()
        self._sync_transport_bytes()

    async def close(self, code: int = 1000, reason: str = "") -> None:
        """安全关闭底层传输连接（兼容测试中仅实现 send_json 的假对象）。"""
        close_fn = getattr(self.transport, "close", None)
        if close_fn is None:
            return
        with contextlib.suppress(Exception):
            await asyncio.wait_for(close_fn(code=code, reason=reason), timeout=2.0)

    def record_inbound(self) -> None:
        """会话循环收到一帧：更新活动时间与计数（供网络可视化）。"""
        self.events_in += 1
        self._record_rate_mark(self._in_rate_marks)
        self.last_seen_at = time.time()
        self._sync_transport_bytes()

    def _record_rate_mark(
        self, marks: deque[float], *, window_seconds: float = 10.0, now: float | None = None
    ) -> None:
        current = time.monotonic() if now is None else now
        marks.append(current)
        cutoff = current - window_seconds
        while marks and marks[0] < cutoff:
            marks.popleft()

    def events_in_rate(self, *, window_seconds: float = 10.0, now: float | None = None) -> float:
        """近 window_seconds 秒内的入站事件速率（events/s）。"""
        current = time.monotonic() if now is None else now
        cutoff = current - window_seconds
        while self._in_rate_marks and self._in_rate_marks[0] < cutoff:
            self._in_rate_marks.popleft()
        return round(len(self._in_rate_marks) / window_seconds, 2)

    def events_out_rate(self, *, window_seconds: float = 10.0, now: float | None = None) -> float:
        """近 window_seconds 秒内的出站事件速率（events/s）。"""
        current = time.monotonic() if now is None else now
        cutoff = current - window_seconds
        while self._out_rate_marks and self._out_rate_marks[0] < cutoff:
            self._out_rate_marks.popleft()
        return round(len(self._out_rate_marks) / window_seconds, 2)

    def refresh_metrics(self) -> None:
        """只读刷新：把传输层字节计数同步到连接元数据（可视化快照用）。"""
        self._sync_transport_bytes()

    def _sync_transport_bytes(self) -> None:
        inbound = getattr(self.transport, "bytes_in", None)
        if isinstance(inbound, int):
            self.bytes_in = inbound
        outbound = getattr(self.transport, "bytes_out", None)
        if isinstance(outbound, int):
            self.bytes_out = outbound

    def allow_event(self, *, limit_per_second: int, now: float | None = None) -> bool:
        """滑动窗口入站限流：返回 False 表示本帧应被拒绝。"""
        current = time.monotonic() if now is None else now
        while self.event_marks and current - self.event_marks[0] >= 1.0:
            self.event_marks.popleft()
        if len(self.event_marks) >= limit_per_second:
            return False
        self.event_marks.append(current)
        return True


class ConnectionManager:
    def __init__(self) -> None:
        self._connections: dict[uuid.UUID, set[Connection]] = {}
        self._max_per_user = 5

    def configure(self, *, max_connections_per_user: int) -> None:
        """应用启动时设置单用户连接上限（M3-OPS-5）。"""
        self._max_per_user = max(1, max_connections_per_user)

    def register(self, connection: Connection) -> bool:
        """注册连接；超过单用户上限时返回 False（调用方负责关闭）。"""
        existing = self._connections.get(connection.user_id)
        if existing is not None and len(existing) >= self._max_per_user:
            logger.warning(
                "ws_connection_limit_exceeded",
                user_id=str(connection.user_id),
                limit=self._max_per_user,
            )
            return False
        self._connections.setdefault(connection.user_id, set()).add(connection)
        logger.info(
            "ws_connected",
            user_id=str(connection.user_id),
            connection_id=connection.connection_id,
            online_users=len(self._connections),
        )
        return True

    def unregister(self, connection: Connection) -> None:
        connections = self._connections.get(connection.user_id)
        if connections is None:
            return
        connections.discard(connection)
        if not connections:
            self._connections.pop(connection.user_id, None)
        logger.info(
            "ws_disconnected",
            user_id=str(connection.user_id),
            connection_id=connection.connection_id,
            online_users=len(self._connections),
        )

    async def send_to_user(
        self,
        user_id: uuid.UUID,
        payload: dict[str, Any],
        *,
        exclude: Connection | None = None,
    ) -> int:
        """给某用户的所有连接投递事件（可排除发起事件的连接），返回成功连接数。"""
        connections = list(self._connections.get(user_id, ()))
        delivered = 0
        for connection in connections:
            if exclude is not None and connection is exclude:
                continue
            try:
                await connection.send_json(payload)
                delivered += 1
            except Exception:
                logger.warning(
                    "ws_send_failed",
                    user_id=str(user_id),
                    connection_id=connection.connection_id,
                )
                self.unregister(connection)
                await connection.close(WS_CLOSE_SLOW_CONSUMER, "slow consumer")
        return delivered

    async def disconnect_session(
        self, session_id: uuid.UUID, *, reason: str = "session revoked"
    ) -> int:
        """主动断开绑定到指定 AuthSession 的所有实时连接（登出 / 吊销）。"""
        targets = [conn for conn in self.connections() if conn.session_id == session_id]
        for conn in targets:
            self.unregister(conn)
            await conn.close(WS_CLOSE_AUTH_FAILED, reason)
        return len(targets)

    async def disconnect_user(
        self,
        user_id: uuid.UUID,
        *,
        exclude_session_id: uuid.UUID | None = None,
        reason: str = "session replaced",
    ) -> int:
        """主动断开指定用户的实时连接（单端登录踢下线 / 禁用账号）。"""
        targets = [
            conn
            for conn in list(self._connections.get(user_id, ()))
            if exclude_session_id is None or conn.session_id != exclude_session_id
        ]
        for conn in targets:
            self.unregister(conn)
            await conn.close(WS_CLOSE_AUTH_FAILED, reason)
        return len(targets)

    async def send_to_users(
        self,
        user_ids: Iterable[uuid.UUID],
        payload: dict[str, Any],
        *,
        exclude: Connection | None = None,
    ) -> int:
        """广播给一组用户（按用户去重、保持入参顺序），返回成功投递的连接数。"""
        delivered = 0
        for user_id in dict.fromkeys(user_ids):
            delivered += await self.send_to_user(user_id, payload, exclude=exclude)
        return delivered

    def is_online(self, user_id: uuid.UUID) -> bool:
        return bool(self._connections.get(user_id))

    @property
    def online_user_count(self) -> int:
        return len(self._connections)

    @property
    def connection_count(self) -> int:
        return sum(len(items) for items in self._connections.values())

    def connections(self) -> list[Connection]:
        """当前全部活动连接（只读快照，供网络可视化）。"""
        return [connection for items in self._connections.values() for connection in items]

    def clear(self) -> None:
        self._connections.clear()


_manager = ConnectionManager()


def get_connection_manager() -> ConnectionManager:
    return _manager
