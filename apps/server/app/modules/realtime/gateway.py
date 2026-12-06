"""WS 网关：握手鉴权 → 注册连接 → 事件循环。

M0：首帧 auth、auth.ok、心跳 ping/pong、错误事件、连接注册/注销。
M1-RT：`message.send` / `message.read` / `typing.start` / `typing.stop` 业务分支。

职责边界：
- 网关只做「协议 → 用例」的翻译与同连接回执；
- 消息落库、幂等、seq、权限全部委托给 messages / conversations 服务；
- 广播不在这里做，而是由 `dispatcher` 订阅领域事件统一下发（REST 与 WS 一致）。

错误语义：协议错误、业务错误（非成员 / 会话不存在 / 限流 / 未实现）都只回 `error`
事件并**保持连接**，只有鉴权失败与握手超时才关闭连接。
"""

from __future__ import annotations

import asyncio
import contextlib
import time
import uuid
from typing import Any, Literal

import structlog
from fastapi import WebSocket, WebSocketDisconnect

from app.core.config import Settings
from app.core.db import get_sessionmaker
from app.core.errors import (
    AppError,
    ErrorCode,
    RateLimitedError,
    ValidationError,
)
from app.core.security import TokenError, decode_access_token
from app.modules.ai import AIRunService
from app.modules.conversations import ConversationService
from app.modules.identity import IdentityService
from app.modules.messages import Mention, MessageSendRequest, MessageService
from app.modules.presence import PresenceService, get_presence_service
from app.modules.realtime.manager import Connection, ConnectionManager, get_connection_manager
from app.modules.realtime.protocol import (
    WS_CLOSE_AUTH_FAILED,
    WS_CLOSE_AUTH_TIMEOUT,
    WS_CLOSE_PROTOCOL_ERROR,
    WSProtocolError,
    auth_ok_event,
    dump,
    error_event,
    message_ack_event,
    parse_client_event,
    pong_event,
    typing_event,
)
from app.modules.realtime.schemas import (
    AICancelClientEvent,
    AIRetryClientEvent,
    AuthClientEvent,
    ClientEventV1,
    MessageReadClientEvent,
    MessageSendClientEvent,
    PingClientEvent,
    TypingStartClientEvent,
    TypingStopClientEvent,
)
from app.modules.realtime.transport import JsonTransport, WebSocketTransport
from app.modules.users import UserOut, UserService

logger = structlog.get_logger(__name__)


async def _close(transport: JsonTransport, code: int, reason: str) -> None:
    with contextlib.suppress(Exception):  # 连接已关闭
        await transport.close(code=code, reason=reason)


async def _load_authenticated_user(
    settings: Settings, token: str
) -> tuple[UserOut, uuid.UUID]:
    """校验 token 与登录会话，并加载用户资料（跨模块只走 service）。"""
    claims = decode_access_token(settings, token)
    async with get_sessionmaker()() as session:
        await IdentityService(session, settings).ensure_active_session(claims.session_id)
        user = await UserService(session).get_by_id(claims.user_id)
        if user.status != "active":
            msg = "用户不存在或已被禁用"
            raise AppError(ErrorCode.UNAUTHORIZED, msg, status_code=401)
        return UserOut.model_validate(user), claims.session_id


async def _load_active_session_user(
    connection: Connection, settings: Settings, session: Any
) -> Any:
    """在长连接业务写操作前复核登录会话与账号状态，防止已吊销/禁用连接继续操作。"""
    if connection.session_id is not None:
        await IdentityService(session, settings).ensure_active_session(connection.session_id)
    user = await UserService(session).get_by_id(connection.user_id)
    if user.status != "active":
        raise AppError(ErrorCode.UNAUTHORIZED, "用户不存在或已被禁用", status_code=401)
    return user


async def handle_connection(websocket: WebSocket, settings: Settings) -> None:
    """WebSocket 入口：升级后交给通用会话循环。"""
    await websocket.accept()
    client = getattr(websocket, "client", None)
    await run_transport_session(
        WebSocketTransport(websocket, max_message_bytes=settings.ws_max_message_bytes),
        settings,
        transport_kind="ws",
        peer_ip=client.host if client is not None else None,
        peer_port=client.port if client is not None else None,
    )


async def run_transport_session(
    transport: JsonTransport,
    settings: Settings,
    *,
    transport_kind: str = "ws",
    peer_ip: str | None = None,
    peer_port: int | None = None,
) -> None:
    """处理一条实时连接的完整生命周期（WebSocket 与 TCP 共用）。"""
    manager = get_connection_manager()

    # ---------------- 1. 握手：5 秒内必须发 auth ----------------
    try:
        raw = await asyncio.wait_for(
            transport.receive_json(),
            timeout=settings.ws_handshake_timeout_seconds,
        )
    except TimeoutError:
        logger.info("ws_auth_timeout")
        await _close(transport, WS_CLOSE_AUTH_TIMEOUT, "auth timeout")
        return
    except (WebSocketDisconnect, asyncio.IncompleteReadError, ConnectionError):
        return
    except (ValueError, KeyError):
        await _safe_send(transport, dump(error_event(ErrorCode.VALIDATION_ERROR, "协议帧不合法")))
        await _close(transport, WS_CLOSE_PROTOCOL_ERROR, "invalid frame")
        return
    except RuntimeError:
        return

    try:
        event = parse_client_event(raw)
    except WSProtocolError as exc:
        await _safe_send(transport, dump(error_event(exc.code, exc.message)))
        await _close(transport, WS_CLOSE_PROTOCOL_ERROR, "invalid frame")
        return

    if not isinstance(event, AuthClientEvent):
        await _safe_send(
            transport,
            dump(error_event(ErrorCode.UNAUTHORIZED, "首帧必须是 auth 事件")),
        )
        await _close(transport, WS_CLOSE_AUTH_FAILED, "auth required")
        return

    # ---------------- 2. 鉴权 ----------------
    try:
        user, session_id = await _load_authenticated_user(settings, event.data.token)
    except TokenError as exc:
        await _safe_send(
            transport,
            dump(
                error_event(
                    ErrorCode.UNAUTHORIZED,
                    str(exc),
                    retryable=True,
                    reply_to=event.id,
                )
            ),
        )
        await _close(transport, WS_CLOSE_AUTH_FAILED, "invalid token")
        return
    except AppError as exc:
        await _safe_send(
            transport,
            dump(error_event(exc.code, exc.message, reply_to=event.id)),
        )
        await _close(transport, WS_CLOSE_AUTH_FAILED, "auth failed")
        return
    except Exception:
        logger.exception("ws_auth_unexpected_error")
        await _safe_send(
            transport,
            dump(error_event(ErrorCode.INTERNAL_ERROR, "服务内部错误")),
        )
        await _close(transport, WS_CLOSE_AUTH_FAILED, "auth failed")
        return

    connection = Connection(
        transport=transport,
        user_id=user.id,
        session_id=session_id,
        send_timeout_seconds=settings.ws_send_timeout_seconds,
        transport_kind=transport_kind,
        peer_ip=peer_ip,
        peer_port=peer_port,
        display_name=user.display_name,
    )
    if not manager.register(connection):
        await _safe_send(
            transport,
            dump(
                error_event(
                    ErrorCode.RATE_LIMITED,
                    "连接数超过上限，请关闭其他设备后重试",
                    retryable=True,
                )
            ),
        )
        await _close(transport, 1013, "too many connections")
        return
    presence = get_presence_service(settings)
    with contextlib.suppress(Exception):
        await presence.set_online(user.id)

    # ---------------- 3. 事件循环 ----------------
    idle_timeout = max(60.0, float(settings.presence_ttl_seconds) * 3.0)
    try:
        await connection.send_json(dump(auth_ok_event(user=user, settings=settings)))
        while True:
            try:
                raw = await asyncio.wait_for(transport.receive_json(), timeout=idle_timeout)
            except TimeoutError:
                logger.info("ws_idle_timeout", user_id=str(user.id))
                await _close(transport, 1001, "idle timeout")
                break
            except (ValueError, KeyError):
                await connection.send_json(
                    dump(error_event(ErrorCode.VALIDATION_ERROR, "协议帧不合法或超过大小上限"))
                )
                continue
            connection.record_inbound()
            await _dispatch(connection, raw, settings)
    except (WebSocketDisconnect, asyncio.IncompleteReadError, ConnectionError):
        logger.info("ws_client_disconnected", user_id=str(user.id))
    except RuntimeError:
        pass
    except Exception:
        logger.exception("ws_loop_error", user_id=str(user.id))
    finally:
        manager.unregister(connection)
        # 多设备/重连：同一用户可能仍有其它连接，只有最后一条断开才能置离线
        with contextlib.suppress(Exception):
            await _mark_offline_if_last_connection(manager, presence, user.id)


async def _mark_offline_if_last_connection(
    manager: ConnectionManager, presence: PresenceService, user_id: uuid.UUID
) -> bool:
    """该用户已无任何在线连接时才置离线，返回是否真的置了离线。

    注意：连接表是**进程内**的；多网关实例部署时需要把连接计数下沉到 Redis，
    否则实例 A 的最后一条连接断开时看不到实例 B 上仍然存在的连接。
    """
    if manager.is_online(user_id):
        return False
    await presence.set_offline(user_id)
    return True


async def _safe_send(transport: JsonTransport, payload: dict[str, object]) -> None:
    with contextlib.suppress(Exception):
        await asyncio.wait_for(transport.send_json(payload), timeout=5.0)


async def _dispatch(connection: Connection, raw: object, settings: Settings) -> None:
    """单帧分发：解析 → 路由 → 统一错误事件（业务错误不断连）。"""
    try:
        event = parse_client_event(raw)
    except WSProtocolError as exc:
        await connection.send_json(dump(error_event(exc.code, exc.message)))
        return

    if not connection.allow_event(limit_per_second=settings.ws_max_events_per_second):
        await connection.send_json(
            dump(
                error_event(
                    ErrorCode.RATE_LIMITED,
                    "操作过于频繁，请稍后重试",
                    retryable=True,
                    reply_to=event.id,
                )
            )
        )
        return

    try:
        # 任何一帧都视为心跳：续期在线 TTL（不广播）
        with contextlib.suppress(Exception):
            await get_presence_service(settings).touch(connection.user_id)
        await _route(connection, event, settings)
    except AppError as exc:
        logger.info(
            "ws_event_rejected",
            user_id=str(connection.user_id),
            event_type=event.type,
            code=exc.code,
        )
        await connection.send_json(
            dump(
                error_event(
                    exc.code,
                    exc.message,
                    retryable=exc.retryable,
                    retry_after_ms=exc.retry_after_ms,
                    detail=exc.detail,
                    reply_to=event.id,
                )
            )
        )
    except Exception:
        logger.exception(
            "ws_dispatch_error",
            user_id=str(connection.user_id),
            event_type=event.type,
        )
        await connection.send_json(
            dump(
                error_event(
                    ErrorCode.INTERNAL_ERROR,
                    "服务内部错误",
                    retryable=True,
                    reply_to=event.id,
                )
            )
        )


async def _route(connection: Connection, event: ClientEventV1, settings: Settings) -> None:
    if isinstance(event, PingClientEvent):
        await connection.send_json(dump(pong_event(event)))
        return
    if isinstance(event, MessageSendClientEvent):
        await _handle_message_send(connection, event, settings)
        return
    if isinstance(event, MessageReadClientEvent):
        await _handle_message_read(connection, event, settings)
        return
    if isinstance(event, TypingStartClientEvent):
        await _handle_typing(connection, event.data.conversation_id, "start", settings)
        return
    if isinstance(event, TypingStopClientEvent):
        await _handle_typing(connection, event.data.conversation_id, "stop", settings)
        return
    if isinstance(event, AICancelClientEvent):
        async with get_sessionmaker()() as session:
            user = await _load_active_session_user(connection, settings, session)
            await AIRunService(session, settings).cancel(user=user, run_id=event.data.run_id)
        return
    if isinstance(event, AIRetryClientEvent):
        async with get_sessionmaker()() as session:
            user = await _load_active_session_user(connection, settings, session)
            await AIRunService(session, settings).retry(
                user=user, run_id=event.data.run_id, api_key=None
            )
        return
    if isinstance(event, AuthClientEvent):
        raise ValidationError("连接已完成鉴权，不能重复发送 auth 事件")
    raise ValidationError(f"不支持的事件类型：{event.type}")


async def _handle_message_send(
    connection: Connection, event: MessageSendClientEvent, settings: Settings
) -> None:
    """发送消息：委托 messages 服务（权限 / seq / 幂等）→ 回执；广播由 dispatcher 完成。"""
    data = event.data

    async with get_sessionmaker()() as session:
        user = await _load_active_session_user(connection, settings, session)
        outcome = await MessageService(session, settings).send(
            user=user,
            conversation_id=data.conversation_id,
            payload=MessageSendRequest(
                client_msg_id=data.client_msg_id,
                kind=data.kind,
                content=data.content,
                reply_to_message_id=data.reply_to_message_id,
                mentions=[
                    Mention(
                        principal_type=m.principal_type,
                        principal_id=m.principal_id,
                        kind=m.kind,
                    )
                    for m in data.mentions
                ],
            ),
        )

    message = outcome.message
    # 幂等命中时服务端返回已有消息（服务层已跳过广播），回执带 duplicate 标记
    await connection.send_json(
        dump(
            message_ack_event(
                client_msg_id=message.client_msg_id or data.client_msg_id,
                message_id=message.id,
                seq=message.seq,
                created_at=message.created_at,
                duplicate=outcome.duplicate,
                reply_to=event.id,
            )
        )
    )


async def _handle_message_read(
    connection: Connection, event: MessageReadClientEvent, settings: Settings
) -> None:
    """已读：委托 messages 服务推进游标；`receipt.read` 由 dispatcher 广播。"""
    data = event.data
    async with get_sessionmaker()() as session:
        user = await _load_active_session_user(connection, settings, session)
        await MessageService(session, settings).mark_read(
            user=user,
            conversation_id=data.conversation_id,
            seq=data.last_read_seq,
        )


async def _handle_typing(
    connection: Connection,
    conversation_id: uuid.UUID,
    state: Literal["start", "stop"],
    settings: Settings,
) -> None:
    """输入中状态：成员校验 → start 限流 → 仅投递给会话其他成员（不落库）。"""
    async with get_sessionmaker()() as session:
        user = await _load_active_session_user(connection, settings, session)
        service = ConversationService(session)
        await service.require_member(
            user=user, conversation_id=conversation_id, action="conversation.read"
        )
        member_ids = await service.get_user_member_ids(conversation_id)

    if state == "start":
        _enforce_typing_rate(connection, conversation_id, settings)

    targets = [member_id for member_id in member_ids if member_id != connection.user_id]
    if not targets:
        return
    await get_connection_manager().send_to_users(
        targets,
        dump(
            typing_event(
                conversation_id=conversation_id,
                user_id=connection.user_id,
                state=state,
            )
        ),
    )


def _enforce_typing_rate(
    connection: Connection, conversation_id: uuid.UUID, settings: Settings
) -> None:
    """每连接每会话的 typing.start 最小间隔（进程内计数，单实例足够）。"""
    interval_ms = settings.ws_typing_min_interval_ms
    if interval_ms <= 0:
        return
    now = time.monotonic()
    last = connection.typing_marks.get(conversation_id)
    if last is not None:
        elapsed_ms = (now - last) * 1000
        if elapsed_ms < interval_ms:
            raise RateLimitedError(
                "输入状态更新过于频繁",
                retry_after_ms=max(1, int(interval_ms - elapsed_ms)),
            )
    if len(connection.typing_marks) >= 256 and conversation_id not in connection.typing_marks:
        oldest_key = min(connection.typing_marks, key=connection.typing_marks.__getitem__)
        connection.typing_marks.pop(oldest_key, None)
    connection.typing_marks[conversation_id] = now


__all__ = ["handle_connection", "run_transport_session"]
