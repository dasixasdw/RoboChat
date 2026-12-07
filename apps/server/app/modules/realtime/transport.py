"""实时传输抽象。

同一套会话循环（握手/路由/广播/在线状态）同时服务两种传输：

- :class:`WebSocketTransport`：浏览器/Tauri 的 WebSocket；
- ``app.modules.realtime.tcp.TcpTransport``：自定义长度前缀帧协议的 TCP。

传输实现只需要提供三个方法：``receive_json`` / ``send_json`` / ``close``。
"""

from __future__ import annotations

import contextlib
import json
from typing import Any, Protocol


class JsonSender(Protocol):
    """只写传输（广播/回执只需要发送能力）。"""

    async def send_json(self, payload: dict[str, Any]) -> None: ...


class JsonTransport(JsonSender, Protocol):
    """可读可写的传输。"""

    async def receive_json(self) -> dict[str, Any]: ...

    async def close(self, code: int, reason: str) -> None: ...


class WebSocketTransport:
    """把 FastAPI/Starlette 的 WebSocket 适配成 :class:`JsonTransport`。"""

    __slots__ = ("_max_message_bytes", "_websocket", "bytes_in", "bytes_out")

    def __init__(self, websocket: Any, *, max_message_bytes: int | None = None) -> None:
        self._websocket = websocket
        self._max_message_bytes = max_message_bytes
        self.bytes_in = 0
        self.bytes_out = 0

    async def receive_json(self) -> dict[str, Any]:
        if self._max_message_bytes is not None and self._max_message_bytes > 0:
            receive_text = getattr(self._websocket, "receive_text", None)
            if callable(receive_text):
                raw_text = await receive_text()
                byte_len = len(raw_text.encode("utf-8"))
                if byte_len > self._max_message_bytes:
                    raise ValueError("消息体超过大小上限")
                parsed = json.loads(raw_text)
                if not isinstance(parsed, dict):
                    raise ValueError("协议帧必须是 JSON 对象")
                self.bytes_in += byte_len
                return parsed
        payload: dict[str, Any] = await self._websocket.receive_json()
        encoded_len = len(json.dumps(payload, ensure_ascii=False).encode("utf-8"))
        if (
            self._max_message_bytes is not None
            and self._max_message_bytes > 0
            and encoded_len > self._max_message_bytes
        ):
            raise ValueError("消息体超过大小上限")
        self.bytes_in += encoded_len
        return payload

    async def send_json(self, payload: dict[str, Any]) -> None:
        encoded_len = len(json.dumps(payload, ensure_ascii=False).encode("utf-8"))
        await self._websocket.send_json(payload)
        self.bytes_out += encoded_len

    async def close(self, code: int, reason: str) -> None:
        with contextlib.suppress(RuntimeError):  # 连接已关闭
            await self._websocket.close(code=code, reason=reason)


__all__ = ["JsonSender", "JsonTransport", "WebSocketTransport"]
