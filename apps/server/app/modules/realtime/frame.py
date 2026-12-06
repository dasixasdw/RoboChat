"""自定义 TCP 帧协议（B 路线）。

帧格式（网络字节序）::

    +---------+---------+-------------------+
    | len:u32 | flags:u8| body (len bytes)  |
    +---------+---------+-------------------+

- ``len``：body 字节数（不含 5 字节头），上限由 ``tcp_max_frame_bytes`` 控制；
- ``flags``：bit0=1 表示 body 是 zlib 压缩的 UTF-8 JSON，0 表示明文 JSON；
- body 必须是 JSON object（与 WebSocket 事件信封一致，便于复用同一套路由）。

与 WebSocket 文本帧相比：

- 没有 HTTP Upgrade 握手，建连后直接收发；
- 没有客户端掩码（每帧省 4 字节掩码 + 异或计算）；
- 5 字节固定头即可切帧，读循环天然处理粘包/半包；
- 大帧自动压缩（zlib），小帧不压缩避免反效果。

读侧提供 :class:`FrameBuffer`（按任意 chunk 喂入）与 :func:`decode_body`；
服务端实际用 ``StreamReader.readexactly`` 读固定头 + body，逻辑更直接。
"""

from __future__ import annotations

import json
import struct
import zlib
from collections.abc import Mapping
from typing import Any

HEADER = struct.Struct(">IB")
HEADER_SIZE = HEADER.size
FLAG_COMPRESSED = 0x01
_ALLOWED_FLAGS = FLAG_COMPRESSED


class FrameError(Exception):
    """帧格式错误（长度非法 / 未知 flags / 解压失败 / 非 JSON object）。"""


def encode_frame(
    payload: Mapping[str, Any],
    *,
    compress_min_bytes: int = 1024,
    compress_level: int = 6,
    max_frame_bytes: int = 2 * 1024 * 1024,
) -> bytes:
    """把事件序列化成带长度前缀的帧；达到阈值且确实变小时压缩。"""
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(raw) > max_frame_bytes:
        raise FrameError("帧负载超过上限")

    flags = 0
    body = raw
    if compress_min_bytes and len(raw) >= compress_min_bytes and compress_level > 0:
        compressed = zlib.compress(raw, compress_level)
        if len(compressed) < len(raw):
            body = compressed
            flags = FLAG_COMPRESSED

    return HEADER.pack(len(body), flags) + body


def decode_body(
    body: bytes,
    flags: int,
    *,
    max_frame_bytes: int = 2 * 1024 * 1024,
) -> dict[str, Any]:
    """校验 flags/长度并还原 JSON object。"""
    if flags & ~_ALLOWED_FLAGS:
        raise FrameError(f"未知的帧 flags: {flags}")
    if len(body) > max_frame_bytes:
        raise FrameError("帧负载超过上限")

    raw = body
    if flags & FLAG_COMPRESSED:
        raw = _inflate(body, max_frame_bytes)

    try:
        payload = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise FrameError("帧负载不是合法 JSON") from exc

    if not isinstance(payload, dict):
        raise FrameError("帧负载必须是 JSON object")
    return payload


def _inflate(body: bytes, max_frame_bytes: int) -> bytes:
    """带大小上限的解压，避免压缩炸弹。"""
    try:
        decompressor = zlib.decompressobj()
        out = decompressor.decompress(body, max_frame_bytes + 1)
        out += decompressor.flush()
    except zlib.error as exc:
        raise FrameError("zlib 解压失败") from exc
    if len(out) > max_frame_bytes:
        raise FrameError("解压后帧负载超过上限")
    if decompressor.unconsumed_tail:
        raise FrameError("压缩帧尾部数据非法")
    return out


class FrameBuffer:
    """增量切帧器：把任意 chunk 喂进来，产出完整 body（用于测试与自定义读循环）。"""

    __slots__ = ("_buffer", "_max_frame_bytes")

    def __init__(self, *, max_frame_bytes: int = 2 * 1024 * 1024) -> None:
        self._buffer = bytearray()
        self._max_frame_bytes = max_frame_bytes

    def feed(self, chunk: bytes) -> list[tuple[int, bytes]]:
        """返回本次能完整解析出的 ``(flags, body)`` 列表；半包留在缓冲区。"""
        self._buffer.extend(chunk)
        frames: list[tuple[int, bytes]] = []
        while len(self._buffer) >= HEADER_SIZE:
            length, flags = HEADER.unpack_from(self._buffer, 0)
            if length > self._max_frame_bytes:
                raise FrameError("帧长度超过上限")
            end = HEADER_SIZE + length
            if len(self._buffer) < end:
                break
            body = bytes(self._buffer[HEADER_SIZE:end])
            del self._buffer[:end]
            frames.append((flags, body))
        return frames


__all__ = [
    "FLAG_COMPRESSED",
    "HEADER_SIZE",
    "FrameBuffer",
    "FrameError",
    "decode_body",
    "encode_frame",
]
