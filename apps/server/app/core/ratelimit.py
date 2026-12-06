"""请求限流（M3-OPS-1）。

设计要点
--------
1. **两种实现，接口一致**：
   - `RedisRateLimiter`：`INCR + EXPIRE` 固定窗口，多实例共享计数（生产推荐）；
   - `InMemoryRateLimiter`：进程内滑动窗口，无 Redis 时降级（单实例仍可用）。
2. **失败开放（fail-open）**：限流器自身异常只记日志、不阻断业务请求——
   限流是保护措施，不能成为新的故障点。
3. **策略分级**：认证类接口（登录/注册/刷新）阈值更严格（防撞库/防刷注册），
   其它 API 用宽松阈值；健康检查与文档豁免。
4. **标识**：已登录用 token 哈希（不解析 JWT，避免额外开销），否则用客户端 IP。
"""

from __future__ import annotations

import time
from collections import defaultdict, deque
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Protocol

import structlog
from redis.asyncio import Redis
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.config import Settings
from app.core.errors import ErrorCode, error_payload
from app.core.redis import get_redis

logger = structlog.get_logger(__name__)

#: 认证类接口：阈值更严格
AUTH_PATHS = ("/auth/login", "/auth/register", "/auth/refresh")
#: 豁免路径（探针/文档不参与限流）
EXEMPT_PREFIXES = ("/healthz", "/api/v1/docs", "/api/v1/openapi.json", "/api/v1/health")


@dataclass(frozen=True, slots=True)
class RateLimitResult:
    """一次限流检查的结果。"""

    allowed: bool
    remaining: int
    retry_after_seconds: int


class RateLimiter(Protocol):
    """限流器接口：按 key 计数，返回是否放行。"""

    async def hit(self, key: str, *, limit: int, window_seconds: int) -> RateLimitResult: ...


class InMemoryRateLimiter:
    """进程内滑动窗口限流（无 Redis 时的降级实现）。"""

    #: 硬上限：防止攻击者伪造大量 Authorization/IP 把进程内存打满。
    #: 达到上限时丢弃最早插入的桶（极端情况下可能短暂放宽限流，但不会 OOM）。
    MAX_BUCKETS = 10_000

    def __init__(self, now: Callable[[], float] = time.monotonic) -> None:
        self._buckets: dict[str, deque[float]] = defaultdict(deque)
        self._now = now

    @property
    def bucket_count(self) -> int:
        """当前保留的 key 数（测试/观测用）。"""
        return len(self._buckets)

    async def hit(self, key: str, *, limit: int, window_seconds: int) -> RateLimitResult:
        now = self._now()
        window_start = now - window_seconds
        bucket = self._buckets[key]
        while bucket and bucket[0] <= window_start:
            bucket.popleft()
        if len(bucket) >= limit:
            retry_after = max(1, int(bucket[0] + window_seconds - now) + 1)
            return RateLimitResult(False, 0, retry_after)
        bucket.append(now)
        while len(self._buckets) > self.MAX_BUCKETS:
            self._buckets.pop(next(iter(self._buckets)))
        return RateLimitResult(True, max(0, limit - len(bucket)), 0)

    def clear(self) -> None:
        """清空所有计数（测试用）。"""
        self._buckets.clear()


_REDIS_FIXED_WINDOW_LUA = """
local current = redis.call('INCR', KEYS[1])
if current == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
    ttl = tonumber(ARGV[1])
end
return {current, ttl}
"""


class RedisRateLimiter:
    """Redis 固定窗口限流（多实例共享；兼容 Redis 6/7，原子 INCR+EXPIRE）。"""

    def __init__(self, client: Redis) -> None:
        self._client = client

    async def hit(self, key: str, *, limit: int, window_seconds: int) -> RateLimitResult:
        bucket = f"ratelimit:{key}:{window_seconds}"
        raw: Any = await self._client.eval(_REDIS_FIXED_WINDOW_LUA, 1, bucket, window_seconds)
        count = int(raw[0])
        ttl = int(raw[1])
        if count > limit:
            return RateLimitResult(False, 0, max(1, ttl))
        return RateLimitResult(True, max(0, limit - count), 0)


class DisabledRateLimiter:
    """关闭限流（测试 / 显式关闭时使用）。"""

    async def hit(self, key: str, *, limit: int, window_seconds: int) -> RateLimitResult:
        return RateLimitResult(True, limit, 0)


def build_limiter(settings: Settings) -> RateLimiter:
    """按当前配置选择实现：Redis 可用则用 Redis，否则进程内。"""
    if not settings.rate_limit_enabled:
        return DisabledRateLimiter()
    client = get_redis()
    if client is not None:
        return RedisRateLimiter(client)
    return InMemoryRateLimiter()


def is_exempt(path: str) -> bool:
    return any(path.startswith(prefix) for prefix in EXEMPT_PREFIXES)


def policy_for(path: str, settings: Settings) -> tuple[str, int, int]:
    """返回 (策略名, 阈值, 窗口秒数)。阈值为 0 表示该分类不限制。"""
    window = max(1, settings.rate_limit_window_seconds)
    if any(path.endswith(suffix) or path.endswith(f"{suffix}/") for suffix in AUTH_PATHS):
        return "auth", settings.rate_limit_auth_requests, window
    return "api", settings.rate_limit_requests, window


def client_key(request: Request) -> str:
    """限流标识：**统一按客户端 IP**。

    之前按任意 `Authorization` 头做哈希，攻击者旋转一个伪造 token 就能落进新桶，
    等于绕过限流（M3-OPS-5）。改为 IP 后无法用请求头绕过；代价是同一 NAT 后的
    用户共享额度——这对本项目的部署形态（自建/小规模）是可接受的取舍。
    """
    host = request.client.host if request.client is not None else "unknown"
    return f"ip:{host}"


def _body_limit_for_path(path: str, settings: Settings) -> int:
    files_prefix = f"{settings.api_prefix.rstrip('/')}/files"
    if path.startswith(files_prefix):
        return settings.files_max_bytes + 4096
    return settings.http_max_body_bytes


class _BodyTooLargeError(Exception):
    def __init__(self, limit: int, received: int) -> None:
        super().__init__("request body too large")
        self.limit = limit
        self.received = received


class BodySizeLimitMiddleware:
    """纯 ASGI 请求体上限中间件：同时拦截 Content-Length 与 chunked 流式超大请求。

    独立于限流开关（`RATE_LIMIT_ENABLED=false` 时仍强制生效），防止无 Content-Length
    的 Transfer-Encoding: chunked 上传耗尽服务端内存。
    """

    def __init__(self, app: ASGIApp, settings: Settings) -> None:
        self._app = app
        self._settings = settings

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return

        path = str(scope.get("path", ""))
        if is_exempt(path):
            await self._app(scope, receive, send)
            return

        limit = _body_limit_for_path(path, self._settings)
        if limit <= 0:
            await self._app(scope, receive, send)
            return

        headers = {k.lower(): v for k, v in scope.get("headers", ())}
        raw_cl = headers.get(b"content-length")
        if raw_cl is not None:
            try:
                declared = int(raw_cl.decode("ascii"))
            except (UnicodeDecodeError, ValueError):
                declared = 0
            if declared > limit:
                response = JSONResponse(
                    status_code=413,
                    content=error_payload(
                        ErrorCode.PAYLOAD_TOO_LARGE,
                        "请求体超过上限",
                        retryable=False,
                        detail={"limit_bytes": limit, "content_length": declared},
                    ),
                )
                await response(scope, receive, send)
                return

        received = 0
        response_started = False

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                chunk = message.get("body", b"")
                received += len(chunk)
                if received > limit:
                    raise _BodyTooLargeError(limit, received)
            return message

        async def tracked_send(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self._app(scope, limited_receive, tracked_send)
        except _BodyTooLargeError as exc:
            if not response_started:
                response = JSONResponse(
                    status_code=413,
                    content=error_payload(
                        ErrorCode.PAYLOAD_TOO_LARGE,
                        "请求体超过上限",
                        retryable=False,
                        detail={"limit_bytes": exc.limit, "received_bytes": exc.received},
                    ),
                )
                await response(scope, receive, send)


class RateLimitMiddleware(BaseHTTPMiddleware):
    """在业务处理前做限流；超限返回 429 + Retry-After。"""

    def __init__(self, app: ASGIApp, settings: Settings) -> None:
        super().__init__(app)
        self._settings = settings
        #: 延迟到首个请求再构建：create_app 阶段 Redis 尚未初始化（lifespan 才 init），
        #: 若此时 build_limiter 会永远选中内存实现，Redis 多实例限流失效。
        self._limiter: RateLimiter | None = None
        self._disabled = not settings.rate_limit_enabled

    def _get_limiter(self) -> RateLimiter:
        if self._limiter is None:
            self._limiter = build_limiter(self._settings)
        return self._limiter

    @property
    def limiter(self) -> RateLimiter:
        return self._get_limiter()

    def _oversize_response(self, request: Request) -> JSONResponse | None:
        """按 Content-Length 前置拒绝超大请求（不读 body，避免占用内存/带宽）。"""
        raw = request.headers.get("content-length")
        if raw is None:
            return None
        try:
            length = int(raw)
        except ValueError:
            return None
        path = request.url.path
        limit = _body_limit_for_path(path, self._settings)
        if limit <= 0 or length <= limit:
            return None
        return JSONResponse(
            status_code=413,
            content=error_payload(
                ErrorCode.PAYLOAD_TOO_LARGE,
                "请求体超过上限",
                retryable=False,
                detail={"limit_bytes": limit, "content_length": length},
            ),
        )

    async def dispatch(self, request: Request, call_next):  # type: ignore[no-untyped-def]
        if is_exempt(request.url.path):
            return await call_next(request)

        oversize = self._oversize_response(request)
        if oversize is not None:
            return oversize

        if self._disabled:
            return await call_next(request)

        name, limit, window = policy_for(request.url.path, self._settings)
        if limit <= 0:
            return await call_next(request)

        key = f"{name}:{client_key(request)}"
        try:
            result = await self._get_limiter().hit(key, limit=limit, window_seconds=window)
        except Exception as exc:
            logger.warning("rate_limit_check_failed", error=str(exc), path=request.url.path)
            return await call_next(request)

        if not result.allowed:
            retry_after_ms = result.retry_after_seconds * 1000
            logger.info(
                "rate_limited",
                path=request.url.path,
                policy=name,
                retry_after_seconds=result.retry_after_seconds,
            )
            return JSONResponse(
                status_code=429,
                content=error_payload(
                    ErrorCode.RATE_LIMITED,
                    "请求过于频繁，请稍后重试",
                    retryable=True,
                    retry_after_ms=retry_after_ms,
                    detail={"policy": name, "limit": limit, "window_seconds": window},
                ),
                headers={
                    "Retry-After": str(max(1, result.retry_after_seconds)),
                    "X-RateLimit-Limit": str(limit),
                    "X-RateLimit-Remaining": "0",
                },
            )

        response: Response = await call_next(request)
        response.headers["X-RateLimit-Limit"] = str(limit)
        response.headers["X-RateLimit-Remaining"] = str(result.remaining)
        return response


__all__ = [
    "BodySizeLimitMiddleware",
    "DisabledRateLimiter",
    "InMemoryRateLimiter",
    "RateLimitMiddleware",
    "RateLimitResult",
    "RateLimiter",
    "RedisRateLimiter",
    "build_limiter",
    "client_key",
    "is_exempt",
    "policy_for",
]
