"""自定义 TCP 传输集成测试（B 路线）。

覆盖：鉴权、粘包/半包、压缩帧、ping/pong、消息发送回执、
会话广播、鉴权失败与超长帧关闭连接。
"""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from collections.abc import AsyncIterator
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from app.core.config import Settings
from app.core.db import Base, get_engine
from app.main import create_app
from app.modules.realtime.frame import HEADER, decode_body, encode_frame

API = "/api/v1"


def _event(
    type_: str, data: dict[str, Any] | None = None, *, id_: str | None = None
) -> dict[str, Any]:
    return {
        "v": 1,
        "id": id_ or uuid.uuid4().hex,
        "ts": int(time.time() * 1000),
        "type": type_,
        "data": data or {},
    }


@pytest_asyncio.fixture
async def tcp_app(test_settings: Settings) -> AsyncIterator[Any]:
    settings = test_settings.model_copy(update={"tcp_enabled": True, "tcp_port": 0})
    application = create_app(settings)
    async with application.router.lifespan_context(application):
        engine = get_engine()
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        yield application


@pytest_asyncio.fixture
async def tcp_http(tcp_app: Any) -> AsyncIterator[AsyncClient]:
    async with AsyncClient(
        transport=ASGITransport(app=tcp_app), base_url="http://testserver"
    ) as client:
        yield client


async def _register(client: AsyncClient, username: str) -> dict[str, Any]:
    response = await client.post(
        f"{API}/auth/register", json={"username": username, "password": "password123"}
    )
    assert response.status_code == 201, response.text
    payload: dict[str, Any] = response.json()
    payload["headers"] = {"Authorization": f"Bearer {payload['tokens']['access_token']}"}
    return payload


def _tcp_port(app: Any) -> int:
    server = app.state.tcp_server
    assert server is not None and server.sockets, "TCP server 未启动"
    return int(server.sockets[0].getsockname()[1])


async def _connect(app: Any) -> tuple[asyncio.StreamReader, asyncio.StreamWriter]:
    return await asyncio.open_connection("127.0.0.1", _tcp_port(app))


async def _send(writer: asyncio.StreamWriter, payload: dict[str, Any]) -> None:
    writer.write(encode_frame(payload))
    await writer.drain()


async def _recv(reader: asyncio.StreamReader, wait_s: float = 5.0) -> dict[str, Any]:
    async def _read() -> dict[str, Any]:
        header = await reader.readexactly(HEADER.size)
        length, flags = HEADER.unpack(header)
        body = await reader.readexactly(length)
        return decode_body(body, flags)

    async with asyncio.timeout(wait_s):
        return await _read()


async def _recv_until(
    reader: asyncio.StreamReader, expected: str, wait_s: float = 8.0
) -> dict[str, Any]:
    """跳过其它下行事件（如 presence.update），直到收到目标类型。"""
    loop = asyncio.get_running_loop()
    deadline = loop.time() + wait_s
    seen: list[str] = []
    while True:
        remaining = max(0.1, deadline - loop.time())
        try:
            event = await _recv(reader, wait_s=remaining)
        except TimeoutError:
            raise AssertionError(f"等待 {expected} 超时；已收到：{[*seen[-6:]]}") from None
        if event.get("type") == expected:
            return event
        seen.append(str(event.get("type")))


async def _auth(reader: asyncio.StreamReader, writer: asyncio.StreamWriter, token: str) -> None:
    await _send(writer, _event("auth", {"token": token}))
    event = await _recv(reader)
    assert event["type"] == "auth.ok", json.dumps(event, ensure_ascii=False)


async def _create_direct(client: AsyncClient, alice: dict[str, Any], bob: dict[str, Any]) -> str:
    response = await client.post(
        f"{API}/conversations",
        json={"type": "direct", "member_ids": [bob["user"]["id"]]},
        headers=alice["headers"],
    )
    assert response.status_code == 201, response.text
    conversation_id: str = response.json()["id"]
    return conversation_id


@pytest.mark.integration
async def test_tcp_auth_ping_and_presence(tcp_app: Any, tcp_http: AsyncClient) -> None:
    alice = await _register(tcp_http, "alice_tcp")
    reader, writer = await _connect(tcp_app)
    try:
        await _auth(reader, writer, alice["tokens"]["access_token"])
        await _send(writer, _event("ping"))
        pong = await _recv(reader)
        assert pong["type"] == "pong"
    finally:
        writer.close()
        await writer.wait_closed()


@pytest.mark.integration
async def test_tcp_sticky_frames_in_one_write(tcp_app: Any, tcp_http: AsyncClient) -> None:
    """两个帧一次 write：服务端按长度前缀切分，分别回 auth.ok / pong。"""
    alice = await _register(tcp_http, "alice_sticky")
    reader, writer = await _connect(tcp_app)
    try:
        auth = encode_frame(_event("auth", {"token": alice["tokens"]["access_token"]}))
        ping = encode_frame(_event("ping"))
        writer.write(auth + ping)  # 粘包
        await writer.drain()
        assert (await _recv(reader))["type"] == "auth.ok"
        assert (await _recv(reader))["type"] == "pong"
    finally:
        writer.close()
        await writer.wait_closed()


@pytest.mark.integration
async def test_tcp_accepts_compressed_frame(tcp_app: Any, tcp_http: AsyncClient) -> None:
    alice = await _register(tcp_http, "alice_compress")
    reader, writer = await _connect(tcp_app)
    try:
        await _auth(reader, writer, alice["tokens"]["access_token"])
        # 大 nonce 触发 zlib 压缩；服务端解压后正常解析
        await _send(writer, _event("ping", {"nonce": "n" * 4000}))
        pong = await _recv(reader)
        assert pong["type"] == "pong"
    finally:
        writer.close()
        await writer.wait_closed()


@pytest.mark.integration
async def test_tcp_message_ack_and_broadcast(tcp_app: Any, tcp_http: AsyncClient) -> None:
    alice = await _register(tcp_http, "alice_msg")
    bob = await _register(tcp_http, "bob_msg")
    conversation_id = await _create_direct(tcp_http, alice, bob)

    ar, aw = await _connect(tcp_app)
    br, bw = await _connect(tcp_app)
    try:
        await _auth(ar, aw, alice["tokens"]["access_token"])
        await _auth(br, bw, bob["tokens"]["access_token"])

        envelope = {
            "v": 1,
            "alg": "P256-ECDH-HKDF-SHA256+A256GCM",
            "body": {"iv": "aXYtMDAwMDAwMDA=", "ct": "Y3QtdGNw"},
            "keys": {
                alice["user"]["id"]: {"epk": "ZXBr", "iv": "aXY=", "ct": "d3JhcHBlZA=="},
                bob["user"]["id"]: {"epk": "ZXBr", "iv": "aXY=", "ct": "d3JhcHBlZA=="},
            },
        }
        await _send(
            aw,
            _event(
                "message.send",
                {
                    "conversation_id": conversation_id,
                    "client_msg_id": f"c-{uuid.uuid4().hex[:16]}",
                    "kind": "text",
                    "content": envelope,
                },
            ),
        )
        ack = await _recv_until(ar, "message.ack")
        assert ack["data"]["seq"] >= 1

        created = await _recv_until(br, "message.created")
        assert created["data"]["message"]["conversation_id"] == conversation_id
    finally:
        for writer in (aw, bw):
            writer.close()
            await writer.wait_closed()


@pytest.mark.integration
async def test_tcp_auth_failure_closes(tcp_app: Any) -> None:
    reader, writer = await _connect(tcp_app)
    try:
        await _send(writer, _event("auth", {"token": "bad-token"}))
        event = await _recv(reader)
        assert event["type"] == "error"
        with pytest.raises((asyncio.IncompleteReadError, ConnectionError)):
            await _recv(reader, wait_s=5.0)
    finally:
        writer.close()
        await writer.wait_closed()


@pytest.mark.integration
async def test_tcp_oversized_frame_closes(tcp_app: Any) -> None:
    settings: Settings = tcp_app.state.settings
    reader, writer = await _connect(tcp_app)
    try:
        writer.write(HEADER.pack(settings.tcp_max_frame_bytes + 1, 0))
        await writer.drain()
        with pytest.raises((asyncio.IncompleteReadError, ConnectionError)):
            await _recv(reader, wait_s=5.0)
    finally:
        writer.close()
        await writer.wait_closed()
