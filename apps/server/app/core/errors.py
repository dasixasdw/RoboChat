"""统一错误模型与异常处理器。

约定：
- 业务代码抛 `AppError` 子类，由全局处理器转成 `{code, message, detail, retryable}`；
- 错误码是前后端契约的一部分（`packages/shared` 同步维护），不要各自造字符串；
- 未捕获异常统一 500 且不泄漏堆栈，日志里带 request_id。
"""

from __future__ import annotations

from typing import Any

import structlog
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.status import HTTP_400_BAD_REQUEST

from app.core.logging import get_logger, get_request_id

logger = get_logger(__name__)


class ErrorCode:
    """错误码常量（与前端 `packages/shared` 的 ERROR_CODES 保持一致）。"""

    VALIDATION_ERROR = "VALIDATION_ERROR"
    UNAUTHORIZED = "UNAUTHORIZED"
    TOKEN_EXPIRED = "TOKEN_EXPIRED"
    FORBIDDEN = "FORBIDDEN"
    NOT_FOUND = "NOT_FOUND"
    CONFLICT = "CONFLICT"
    PAYLOAD_TOO_LARGE = "PAYLOAD_TOO_LARGE"
    RATE_LIMITED = "RATE_LIMITED"
    NOT_IMPLEMENTED = "NOT_IMPLEMENTED"
    INTERNAL_ERROR = "INTERNAL_ERROR"
    AUTH_TIMEOUT = "AUTH_TIMEOUT"
    PROTOCOL_VERSION_UNSUPPORTED = "PROTOCOL_VERSION_UNSUPPORTED"
    SLOW_CONSUMER = "SLOW_CONSUMER"
    PROVIDER_ERROR = "PROVIDER_ERROR"
    QUOTA_EXCEEDED = "QUOTA_EXCEEDED"
    CONTEXT_TOO_LONG = "CONTEXT_TOO_LONG"
    CANCELLED = "CANCELLED"
    #: Bot 无法解密会话上下文（没有 Bot 密钥 / 格式不支持）
    BOT_CONTEXT_UNAVAILABLE = "BOT_CONTEXT_UNAVAILABLE"
    #: Bot 回复加密失败（缺少 Bot 密钥 / 成员公钥不可用），任务明确失败
    BOT_REPLY_ENCRYPT_FAILED = "BOT_REPLY_ENCRYPT_FAILED"
    #: Bot 服务端定稿失败（加密成功但落消息失败）
    BOT_FINALIZE_FAILED = "BOT_FINALIZE_FAILED"
    #: 模型请求调用了一个不存在的工具
    TOOL_NOT_FOUND = "TOOL_NOT_FOUND"
    #: 工具参数校验失败
    TOOL_VALIDATION_ERROR = "TOOL_VALIDATION_ERROR"
    #: 工具执行失败
    TOOL_EXECUTION_ERROR = "TOOL_EXECUTION_ERROR"
    #: 工具调用循环超过最大轮数
    TOOL_LOOP_LIMIT = "TOOL_LOOP_LIMIT"
    #: 结构化 AI 功能（总结/待办）解析模型输出失败
    AI_FEATURE_ERROR = "AI_FEATURE_ERROR"


_HTTP_STATUS_TO_CODE: dict[int, str] = {
    400: ErrorCode.VALIDATION_ERROR,
    401: ErrorCode.UNAUTHORIZED,
    403: ErrorCode.FORBIDDEN,
    404: ErrorCode.NOT_FOUND,
    409: ErrorCode.CONFLICT,
    413: ErrorCode.PAYLOAD_TOO_LARGE,
    422: ErrorCode.VALIDATION_ERROR,
    429: ErrorCode.RATE_LIMITED,
    500: ErrorCode.INTERNAL_ERROR,
    501: ErrorCode.NOT_IMPLEMENTED,
}


class AppError(Exception):
    """可预期的业务错误。"""

    def __init__(
        self,
        code: str,
        message: str,
        *,
        status_code: int = HTTP_400_BAD_REQUEST,
        detail: dict[str, Any] | None = None,
        retryable: bool = False,
        retry_after_ms: int | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.detail = detail
        self.retryable = retryable
        self.retry_after_ms = retry_after_ms
        self.headers = headers


class ValidationError(AppError):
    def __init__(self, message: str = "请求参数不合法", **kwargs: Any) -> None:
        super().__init__(ErrorCode.VALIDATION_ERROR, message, status_code=422, **kwargs)


class UnauthorizedError(AppError):
    def __init__(
        self,
        message: str = "未认证或登录已失效",
        *,
        token_expired: bool = False,
        **kwargs: Any,
    ) -> None:
        code = ErrorCode.TOKEN_EXPIRED if token_expired else ErrorCode.UNAUTHORIZED
        super().__init__(code, message, status_code=401, **kwargs)


class ForbiddenError(AppError):
    def __init__(self, message: str = "没有权限执行该操作", **kwargs: Any) -> None:
        super().__init__(ErrorCode.FORBIDDEN, message, status_code=403, **kwargs)


class NotFoundError(AppError):
    def __init__(self, message: str = "资源不存在", **kwargs: Any) -> None:
        super().__init__(ErrorCode.NOT_FOUND, message, status_code=404, **kwargs)


class ConflictError(AppError):
    def __init__(self, message: str = "资源冲突", **kwargs: Any) -> None:
        super().__init__(ErrorCode.CONFLICT, message, status_code=409, **kwargs)


class PayloadTooLargeError(AppError):
    def __init__(self, message: str = "内容超出大小限制", **kwargs: Any) -> None:
        super().__init__(ErrorCode.PAYLOAD_TOO_LARGE, message, status_code=413, **kwargs)


class RateLimitedError(AppError):
    def __init__(
        self,
        message: str = "请求过于频繁，请稍后重试",
        *,
        retry_after_ms: int = 1000,
        **kwargs: Any,
    ) -> None:
        super().__init__(
            ErrorCode.RATE_LIMITED,
            message,
            status_code=429,
            retryable=True,
            retry_after_ms=retry_after_ms,
            headers={"Retry-After": str(max(1, retry_after_ms // 1000))},
            **kwargs,
        )


class NotImplementedError_(AppError):
    def __init__(self, message: str = "该能力尚未实现", **kwargs: Any) -> None:
        super().__init__(ErrorCode.NOT_IMPLEMENTED, message, status_code=501, **kwargs)


def error_payload(
    code: str,
    message: str,
    *,
    detail: dict[str, Any] | None = None,
    retryable: bool = False,
    retry_after_ms: int | None = None,
) -> dict[str, Any]:
    """错误响应体（REST 与 WS 共用）。"""
    payload: dict[str, Any] = {"code": code, "message": message, "retryable": retryable}
    if detail is not None:
        payload["detail"] = detail
    if retry_after_ms is not None:
        payload["retry_after_ms"] = retry_after_ms
    return payload


def _json_safe_validation_errors(exc: RequestValidationError) -> list[dict[str, Any]]:
    errors: list[dict[str, Any]] = []
    for err in exc.errors():
        errors.append(
            {
                "loc": [str(part) for part in err.get("loc", ())],
                "msg": str(err.get("msg", "")),
                "type": str(err.get("type", "")),
            }
        )
    return errors


def install_exception_handlers(app: FastAPI) -> None:
    """注册全局异常处理器（在 create_app 中调用）。"""

    @app.exception_handler(AppError)
    async def _handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content=error_payload(
                exc.code,
                exc.message,
                detail=exc.detail,
                retryable=exc.retryable,
                retry_after_ms=exc.retry_after_ms,
            ),
            headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def _handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content=error_payload(
                ErrorCode.VALIDATION_ERROR,
                "请求参数不合法",
                detail={"errors": _json_safe_validation_errors(exc)},
            ),
        )

    @app.exception_handler(StarletteHTTPException)
    async def _handle_http_exception(
        _request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        code = _HTTP_STATUS_TO_CODE.get(exc.status_code, ErrorCode.INTERNAL_ERROR)
        message = exc.detail if isinstance(exc.detail, str) else "请求失败"
        return JSONResponse(
            status_code=exc.status_code,
            content=error_payload(code, message),
            headers=getattr(exc, "headers", None),
        )

    @app.exception_handler(Exception)
    async def _handle_unexpected(request: Request, exc: Exception) -> JSONResponse:
        logger.exception(
            "unhandled_exception",
            path=request.url.path,
            method=request.method,
            error=str(exc),
            request_id=get_request_id(),
        )
        structlog.contextvars.unbind_contextvars()
        # ServerErrorMiddleware 位于 CORSMiddleware 外侧；补齐允许来源的 CORS 头，
        # 避免桌面端 WebView2 把 500 误判为「无法连接服务器」。
        headers: dict[str, str] = {}
        origin = request.headers.get("origin")
        settings = getattr(request.app.state, "settings", None)
        allowed_origins = getattr(settings, "cors_origins", ()) if settings is not None else ()
        if origin and ("*" in allowed_origins or origin in allowed_origins):
            headers["Access-Control-Allow-Origin"] = origin
            headers["Access-Control-Allow-Credentials"] = "true"
            headers["Vary"] = "Origin"
        return JSONResponse(
            status_code=500,
            content=error_payload(ErrorCode.INTERNAL_ERROR, "服务器内部错误，请稍后重试"),
            headers=headers or None,
        )
