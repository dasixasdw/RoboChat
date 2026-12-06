"""自定义 TCP Socket 入口（B 路线）。

与 WebSocket 共用同一套会话循环（:func:`run_transport_session`）：
握手鉴权、事件路由、广播、在线状态、限流全部复用，只是字节流换成
:mod:`app.modules.realtime.frame` 定义的长度前缀帧协议。

一个客户端连接对应一个 :class:`TcpTransport`；连接注册到同一个
``ConnectionManager``，因此 WS 与 TCP 客户端可以互相收发消息。
"""

from __future__ import annotations

import asyncio
import contextlib
from typing import Any

import structlog

from app.core.config import Settings
from app.modules.realtime.frame import HEADER, FrameError, decode_body, encode_frame
from app.modules.realtime.gateway import run_transport_session

logger = structlog.get_logger(__name__)


class TcpTransport:
    """把 ``asyncio`` 的 StreamReader/StreamWriter 适配成实时传输。"""

    __slots__ = ("_reader", "_settings", "_writer", "bytes_in", "bytes_out")

    def __init__(
        self,
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
        settings: Settings,
    ) -> None:
        self._reader = reader
        self._writer = writer
        self._settings = settings
        #: 网络可视化用的字节计数（帧头 + 帧体）
        self.bytes_in = 0
        self.bytes_out = 0

    async def receive_json(self) -> dict[str, Any]:
        header = await self._reader.readexactly(HEADER.size)
        length, flags = HEADER.unpack(header)
        if length > self._settings.tcp_max_frame_bytes:
            raise FrameError("帧长度超过上限")
        body = await self._reader.readexactly(length)
        self.bytes_in += HEADER.size + len(body)
        return decode_body(body, flags, max_frame_bytes=self._settings.tcp_max_frame_bytes)

    async def send_json(self, payload: dict[str, Any]) -> None:
        data = encode_frame(
            payload,
            compress_min_bytes=self._settings.tcp_compress_min_bytes,
            compress_level=self._settings.tcp_compress_level,
            max_frame_bytes=self._settings.tcp_max_frame_bytes,
        )
        self._writer.write(data)
        await self._writer.drain()
        self.bytes_out += len(data)

    async def close(self, code: int, reason: str) -> None:
        with contextlib.suppress(Exception):
            if not self._writer.is_closing():
                self._writer.close()
            await asyncio.wait_for(self._writer.wait_closed(), timeout=2.0)


_MAX_CONCURRENT_TCP_CONNECTIONS = 2048


async def start_tcp_server(settings: Settings) -> asyncio.Server:
    """启动 TCP 监听；返回的 server 由调用方在应用关闭时关闭。"""
    active_connections = 0

    async def _handle_client(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        nonlocal active_connections
        if active_connections >= _MAX_CONCURRENT_TCP_CONNECTIONS:
            with contextlib.suppress(Exception):
                writer.close()
                await asyncio.wait_for(writer.wait_closed(), timeout=1.0)
            return
        active_connections += 1
        peer = writer.get_extra_info("peername")
        peer_ip, peer_port = (None, None)
        if isinstance(peer, tuple) and len(peer) >= 2:
            peer_ip, peer_port = str(peer[0]), int(peer[1])
        transport = TcpTransport(reader, writer, settings)
        try:
            await run_transport_session(
                transport,
                settings,
                transport_kind="tcp",
                peer_ip=peer_ip,
                peer_port=peer_port,
            )
        except (asyncio.IncompleteReadError, ConnectionError):
            logger.info("tcp_client_disconnected", peer=str(peer))
        except FrameError as exc:
            logger.info("tcp_protocol_error", peer=str(peer), error=str(exc))
        except Exception:
            logger.exception("tcp_connection_error", peer=str(peer))
        finally:
            active_connections = max(0, active_connections - 1)
            await transport.close(1000, "closed")

    server = await asyncio.start_server(
        _handle_client,
        host=settings.tcp_host,
        port=settings.tcp_port,
    )
    logger.info(
        "tcp_server_started",
        host=settings.tcp_host,
        port=server.sockets[0].getsockname()[1] if server.sockets else settings.tcp_port,
    )
    return server


__all__ = ["TcpTransport", "start_tcp_server"]
