"""实时业务事件集成测试（M1-RT 验收）。

用内存 WebSocket 替身驱动真实网关，覆盖：

- `message.send`：权限校验 → 事务内 seq → 回执 `message.ack` → 其他成员收到 `message.created`；
- `client_msg_id` 幂等：重复发送只入库一次、回执 `duplicate=True`、不重复广播；
- 非成员 / 会话不存在：`FORBIDDEN` / `NOT_FOUND`，不落库且**不断连**；
- `message.read`：游标前进 → 其他成员收到 `receipt.read`；
- `typing.start/stop`：只发给其他成员、start 限流、stop 不受限；
- E2EE 硬约束：WS 事件里的 `content` 就是客户端密文信封，服务端不产生明文；
- 未实现能力（`ai.cancel`）与未知事件返回明确错误码。
"""

from __future__ import annotations

import asyncio
import contextlib
import uuid
from types import SimpleNamespace
from typing import Any

import pytest
from httpx import AsyncClient

from app.modules.realtime import get_connection_manager
from app.modules.realtime.gateway import handle_connection

API = "/api/v1"
PASSWORD = "password123"
AUTH_TIMEOUT = 3.0
SECRET_TEXT = "这周的实验报告我来写"


# ---------------------------------------------------------------------------
# 测试替身
# ---------------------------------------------------------------------------


class FakeWebSocket:
    """只实现网关用到的最小 WebSocket 协议。"""

    def __init__(self) -> None:
        self.inbox: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self.sent: list[dict[str, Any]] = []
        self.accepted = False
        self.closed: tuple[int, str] | None = None
        #: 与真实 Starlette WebSocket 对齐，供网络可视化记录对端地址
        self.client = SimpleNamespace(host="127.0.0.1", port=54321)

    async def accept(self) -> None:
        self.accepted = True

    async def receive_json(self) -> dict[str, Any]:
        return await self.inbox.get()

    async def send_json(self, payload: dict[str, Any]) -> None:
        self.sent.append(payload)

    async def close(self, code: int = 1000, reason: str = "") -> None:
        self.closed = (code, reason)

    def feed(self, frame: dict[str, Any]) -> None:
        self.inbox.put_nowait(frame)

    def of_type(self, event_type: str) -> list[dict[str, Any]]:
        return [frame for frame in self.sent if frame["type"] == event_type]


class WSClient:
    """把 `handle_connection` 跑在后台任务里，并提供「等事件到达」的断言辅助。"""

    def __init__(self, app: Any, token: str) -> None:
        self.app = app
        self.token = token
        self.ws = FakeWebSocket()
        self._task: asyncio.Task[None] | None = None

    async def __aenter__(self) -> WSClient:
        self.ws.feed(_auth_frame(self.token))
        self._task = asyncio.create_task(handle_connection(self.ws, self.app.state.settings))
        await self.wait_count("auth.ok", 1, limit_s=AUTH_TIMEOUT)
        return self

    async def __aexit__(self, *_exc: object) -> None:
        if self._task is None:
            return
        self._task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await self._task

    def send(self, frame: dict[str, Any]) -> None:
        self.ws.feed(frame)

    async def wait_count(
        self, event_type: str, count: int, *, limit_s: float = 3.0
    ) -> list[dict[str, Any]]:
        loop = asyncio.get_running_loop()
        deadline = loop.time() + limit_s
        while True:
            frames = self.ws.of_type(event_type)
            if len(frames) >= count:
                return frames
            if loop.time() > deadline:
                journal = [
                    {"type": frame["type"], "data": frame.get("data")} for frame in self.ws.sent
                ]
                raise AssertionError(f"等待 {event_type} × {count} 超时；已收事件：{journal}")
            await asyncio.sleep(0.005)

    async def wait_for(self, event_type: str, *, limit_s: float = 3.0) -> dict[str, Any]:
        return (await self.wait_count(event_type, 1, limit_s=limit_s))[0]


# ---------------------------------------------------------------------------
# 工具
# ---------------------------------------------------------------------------


def _frame(event_type: str, data: dict[str, Any]) -> dict[str, Any]:
    return {
        "v": 1,
        "id": f"{event_type}-{uuid.uuid4().hex[:8]}",
        "type": event_type,
        "ts": 1767225600000,
        "data": data,
    }


def _auth_frame(token: str) -> dict[str, Any]:
    return _frame("auth", {"token": token})


def _envelope(recipient_ids: list[str], *, marker: str = "cipher") -> dict[str, Any]:
    """构造一个"看起来像密文"的信封；服务端只做结构校验，无法解开。"""
    return {
        "v": 1,
        "alg": "P256-ECDH-HKDF-SHA256+A256GCM",
        "body": {"iv": "aXYtMDAwMDAwMDA=", "ct": f"Y3Q-{marker}"},
        "keys": {
            recipient: {"epk": "ZXBr", "iv": "aXY=", "ct": f"d3JhcHBlZC0{marker}"}
            for recipient in recipient_ids
        },
    }


def _send_frame(
    conversation_id: str,
    client_msg_id: str,
    content: dict[str, Any],
    mentions: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    data: dict[str, Any] = {
        "conversation_id": conversation_id,
        "client_msg_id": client_msg_id,
        "kind": "text",
        "content": content,
    }
    if mentions is not None:
        data["mentions"] = mentions
    return _frame("message.send", data)


def _read_frame(conversation_id: str, last_read_seq: int) -> dict[str, Any]:
    return _frame(
        "message.read",
        {"conversation_id": conversation_id, "last_read_seq": last_read_seq},
    )


def _typing_frame(conversation_id: str, start: bool = True) -> dict[str, Any]:
    return _frame(
        "typing.start" if start else "typing.stop",
        {"conversation_id": conversation_id},
    )


@pytest.fixture(autouse=True)
def _reset_connection_manager() -> Any:
    get_connection_manager().clear()
    yield
    get_connection_manager().clear()


async def _register(client: AsyncClient, username: str) -> dict[str, Any]:
    response = await client.post(
        f"{API}/auth/register", json={"username": username, "password": PASSWORD}
    )
    assert response.status_code == 201, response.text
    payload: dict[str, Any] = response.json()
    payload["headers"] = {"Authorization": f"Bearer {payload['tokens']['access_token']}"}
    return payload


async def _direct_conversation(
    client: AsyncClient, alice: dict[str, Any], bob: dict[str, Any]
) -> str:
    response = await client.post(
        f"{API}/conversations",
        json={"type": "direct", "member_ids": [bob["user"]["id"]]},
        headers=alice["headers"],
    )
    assert response.status_code == 201, response.text
    conversation_id: str = response.json()["id"]
    return conversation_id


# ---------------------------------------------------------------------------
# message.send
# ---------------------------------------------------------------------------


@pytest.mark.integration
async def test_message_send_acks_sender_and_broadcasts_ciphertext(
    app: Any, client: AsyncClient
) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct_conversation(client, alice, bob)
    envelope = _envelope([alice["user"]["id"], bob["user"]["id"]])

    async with (
        WSClient(app, alice["tokens"]["access_token"]) as alice_ws,
        WSClient(app, bob["tokens"]["access_token"]) as bob_ws,
    ):
        alice_ws.send(_send_frame(conversation_id, "client-msg-0001", envelope))
        ack = await alice_ws.wait_for("message.ack")
        created = await bob_ws.wait_for("message.created")

    assert ack["data"]["client_msg_id"] == "client-msg-0001"
    assert ack["data"]["seq"] == 1
    assert ack["data"]["duplicate"] is False
    assert ack["reply_to"] is not None

    message = created["data"]["message"]
    assert message["conversation_id"] == conversation_id
    assert message["seq"] == 1
    assert message["sender"]["id"] == alice["user"]["id"]
    assert message["sender"]["display_name"] == alice["user"]["display_name"]
    assert message["content"] == envelope  # 密文原样透传，服务端不产生明文
    assert SECRET_TEXT not in str(created)

    # 发送者自己的连接只收到 ack，不会重复收到 created
    assert alice_ws.ws.of_type("message.created") == []

    history = await client.get(
        f"{API}/conversations/{conversation_id}/messages", headers=alice["headers"]
    )
    assert history.status_code == 200
    assert history.json()["items"][0]["seq"] == 1


@pytest.mark.integration
async def test_message_send_is_idempotent_by_client_msg_id(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct_conversation(client, alice, bob)
    envelope = _envelope([alice["user"]["id"], bob["user"]["id"]])

    async with (
        WSClient(app, alice["tokens"]["access_token"]) as alice_ws,
        WSClient(app, bob["tokens"]["access_token"]) as bob_ws,
    ):
        alice_ws.send(_send_frame(conversation_id, "client-msg-dup01", envelope))
        first = await alice_ws.wait_for("message.ack")
        await bob_ws.wait_for("message.created")

        alice_ws.send(_send_frame(conversation_id, "client-msg-dup01", envelope))
        acks = await alice_ws.wait_count("message.ack", 2)
        second = acks[1]
        await asyncio.sleep(0.05)

        assert second["data"]["duplicate"] is True
        assert second["data"]["seq"] == first["data"]["seq"]
        assert second["data"]["message_id"] == first["data"]["message_id"]
        assert len(bob_ws.ws.of_type("message.created")) == 1

    history = await client.get(
        f"{API}/conversations/{conversation_id}/messages", headers=alice["headers"]
    )
    assert len(history.json()["items"]) == 1


@pytest.mark.integration
async def test_message_send_allocates_monotonic_seq(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct_conversation(client, alice, bob)
    envelope = _envelope([alice["user"]["id"], bob["user"]["id"]])

    async with (
        WSClient(app, alice["tokens"]["access_token"]) as alice_ws,
        WSClient(app, bob["tokens"]["access_token"]) as bob_ws,
    ):
        for index in range(3):
            alice_ws.send(_send_frame(conversation_id, f"client-msg-seq{index:02d}", envelope))
            await alice_ws.wait_count("message.ack", index + 1)

        assert [ack["data"]["seq"] for ack in alice_ws.ws.of_type("message.ack")] == [1, 2, 3]
        assert len(bob_ws.ws.of_type("message.created")) == 3


@pytest.mark.integration
async def test_message_send_rejects_non_member_without_closing(
    app: Any, client: AsyncClient
) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    carol = await _register(client, "carol")
    conversation_id = await _direct_conversation(client, alice, bob)
    envelope = _envelope([alice["user"]["id"], bob["user"]["id"]])

    async with WSClient(app, carol["tokens"]["access_token"]) as carol_ws:
        carol_ws.send(_send_frame(conversation_id, "client-msg-hack1", envelope))
        error = await carol_ws.wait_for("error")
        assert error["data"]["code"] == "FORBIDDEN"

        # 业务错误不断连：紧接着的 ping 仍然正常
        carol_ws.send(_frame("ping", {"nonce": "still-alive"}))
        pong = await carol_ws.wait_for("pong")
        assert pong["data"]["nonce"] == "still-alive"
        assert carol_ws.ws.closed is None


@pytest.mark.integration
async def test_message_send_rejects_unknown_conversation(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    envelope = _envelope([alice["user"]["id"]])

    async with WSClient(app, alice["tokens"]["access_token"]) as alice_ws:
        alice_ws.send(_send_frame(str(uuid.uuid4()), "client-msg-ghost", envelope))
        error = await alice_ws.wait_for("error")

    assert error["data"]["code"] == "NOT_FOUND"


# ---------------------------------------------------------------------------
# message.read
# ---------------------------------------------------------------------------


@pytest.mark.integration
async def test_message_send_accepts_mentions(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct_conversation(client, alice, bob)
    envelope = _envelope([alice["user"]["id"], bob["user"]["id"]])

    async with (
        WSClient(app, alice["tokens"]["access_token"]) as alice_ws,
        WSClient(app, bob["tokens"]["access_token"]) as bob_ws,
    ):
        alice_ws.send(
            _send_frame(
                conversation_id,
                "client-msg-mention1",
                envelope,
                mentions=[{"principal_type": "user", "principal_id": bob["user"]["id"]}],
            )
        )
        ack = await alice_ws.wait_for("message.ack")
        assert ack["data"]["message_id"]
        created = await bob_ws.wait_for("message.created")
        assert created["data"]["message"]["conversation_id"] == conversation_id


@pytest.mark.integration
async def test_message_read_broadcasts_receipt(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct_conversation(client, alice, bob)
    envelope = _envelope([alice["user"]["id"], bob["user"]["id"]])

    async with (
        WSClient(app, alice["tokens"]["access_token"]) as alice_ws,
        WSClient(app, bob["tokens"]["access_token"]) as bob_ws,
    ):
        alice_ws.send(_send_frame(conversation_id, "client-msg-read01", envelope))
        await alice_ws.wait_for("message.ack")
        await bob_ws.wait_for("message.created")

        bob_ws.send(_read_frame(conversation_id, 1))
        receipt = await alice_ws.wait_for("receipt.read")

    assert receipt["data"]["conversation_id"] == conversation_id
    assert receipt["data"]["user_id"] == bob["user"]["id"]
    assert receipt["data"]["last_read_seq"] == 1

    # 未读数归零（REST 与 WS 共用同一游标）
    conversations = await client.get(f"{API}/conversations", headers=bob["headers"])
    item = next(c for c in conversations.json()["items"] if c["id"] == conversation_id)
    assert item["unread"] == 0


@pytest.mark.integration
async def test_message_read_rejects_non_member(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    carol = await _register(client, "carol")
    conversation_id = await _direct_conversation(client, alice, bob)

    async with WSClient(app, carol["tokens"]["access_token"]) as carol_ws:
        carol_ws.send(_read_frame(conversation_id, 1))
        error = await carol_ws.wait_for("error")

    assert error["data"]["code"] == "FORBIDDEN"


# ---------------------------------------------------------------------------
# typing
# ---------------------------------------------------------------------------


@pytest.mark.integration
async def test_typing_is_delivered_to_other_members_only(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct_conversation(client, alice, bob)

    async with (
        WSClient(app, alice["tokens"]["access_token"]) as alice_ws,
        WSClient(app, bob["tokens"]["access_token"]) as bob_ws,
    ):
        alice_ws.send(_typing_frame(conversation_id, start=True))
        start = await bob_ws.wait_for("typing")

        alice_ws.send(_typing_frame(conversation_id, start=False))
        events = await bob_ws.wait_count("typing", 2)

    assert start["data"]["user_id"] == alice["user"]["id"]
    assert start["data"]["state"] == "start"
    assert events[1]["data"]["state"] == "stop"
    assert alice_ws.ws.of_type("typing") == []


@pytest.mark.integration
async def test_typing_start_is_rate_limited_but_stop_is_not(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    conversation_id = await _direct_conversation(client, alice, bob)

    async with (
        WSClient(app, alice["tokens"]["access_token"]) as alice_ws,
        WSClient(app, bob["tokens"]["access_token"]) as bob_ws,
    ):
        alice_ws.send(_typing_frame(conversation_id, start=True))
        await bob_ws.wait_for("typing")

        alice_ws.send(_typing_frame(conversation_id, start=True))
        error = await alice_ws.wait_for("error")
        assert error["data"]["code"] == "RATE_LIMITED"
        assert error["data"]["retryable"] is True
        assert 1 <= error["data"]["retry_after_ms"] <= 1000

        # stop 必须放行，否则对端会一直显示「输入中」
        alice_ws.send(_typing_frame(conversation_id, start=False))
        events = await bob_ws.wait_count("typing", 2)
        assert events[1]["data"]["state"] == "stop"


@pytest.mark.integration
async def test_typing_rejects_non_member(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    carol = await _register(client, "carol")
    conversation_id = await _direct_conversation(client, alice, bob)

    async with WSClient(app, carol["tokens"]["access_token"]) as carol_ws:
        carol_ws.send(_typing_frame(conversation_id, start=True))
        error = await carol_ws.wait_for("error")

    assert error["data"]["code"] == "FORBIDDEN"


# ---------------------------------------------------------------------------
# 契约收敛
# ---------------------------------------------------------------------------


@pytest.mark.integration
async def test_ai_cancel_unknown_run_returns_not_found(app: Any, client: AsyncClient) -> None:
    alice = await _register(client, "alice")

    async with WSClient(app, alice["tokens"]["access_token"]) as alice_ws:
        alice_ws.send(_frame("ai.cancel", {"run_id": str(uuid.uuid4())}))
        error = await alice_ws.wait_for("error")

    assert error["data"]["code"] == "NOT_FOUND"
    assert error["reply_to"] is not None


@pytest.mark.integration
async def test_unknown_event_returns_validation_error_and_keeps_connection(
    app: Any, client: AsyncClient
) -> None:
    alice = await _register(client, "alice")

    async with WSClient(app, alice["tokens"]["access_token"]) as alice_ws:
        alice_ws.send(_frame("not.a.real.event", {}))
        error = await alice_ws.wait_for("error")
        assert error["data"]["code"] == "VALIDATION_ERROR"

        alice_ws.send(_frame("ping", {"nonce": "after-error"}))
        pong = await alice_ws.wait_for("pong")
        assert pong["data"]["nonce"] == "after-error"
        assert alice_ws.ws.closed is None
