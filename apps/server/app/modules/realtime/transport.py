"""实时传输抽象。

同一套会话循环（握手/路由/广播/在线状态）同时服务两种传输：

- :class:`WebSocketTransport`：浏览器/Tauri 的 WebSocket；
- ``app.modules.realtime.tcp.TcpTransport``：自定义长度前缀帧协议的 TCP。

传输实现只需要提供三个方法：``receive_json`` / ``send_json`` / ``close``。
"""

from __future__ import annotations

import contextlib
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

    __slots__ = ("_websocket",)

    def __init__(self, websocket: Any) -> None:
        self._websocket = websocket

    async def receive_json(self) -> dict[str, Any]:
        payload: dict[str, Any] = await self._websocket.receive_json()
        return payload

    async def send_json(self, payload: dict[str, Any]) -> None:
        await self._websocket.send_json(payload)

    async def close(self, code: int, reason: str) -> None:
        with contextlib.suppress(RuntimeError):  # 连接已关闭
            await self._websocket.close(code=code, reason=reason)


__all__ = ["JsonSender", "JsonTransport", "WebSocketTransport"]
