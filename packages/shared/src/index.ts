/** RoboChat 跨端共享常量、错误模型与纯工具（无运行时依赖）。 */

export const APP_NAME = 'RoboChat';
export const APP_VERSION = '0.1.0';
export const API_PREFIX = '/api/v1';
export const WS_PROTOCOL_VERSION = 1;

/**
 * 错误码（与后端 app/core/errors.py 的 ErrorCode 保持一致）。
 * 新增错误码必须同时改两端；契约文档见 docs/protocol.md §10。
 */
export const ERROR_CODES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  RATE_LIMITED: 'RATE_LIMITED',
  NOT_IMPLEMENTED: 'NOT_IMPLEMENTED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  AUTH_TIMEOUT: 'AUTH_TIMEOUT',
  PROTOCOL_VERSION_UNSUPPORTED: 'PROTOCOL_VERSION_UNSUPPORTED',
  SLOW_CONSUMER: 'SLOW_CONSUMER',
  PROVIDER_ERROR: 'PROVIDER_ERROR',
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
  CONTEXT_TOO_LONG: 'CONTEXT_TOO_LONG',
  BOT_CONTEXT_UNAVAILABLE: 'BOT_CONTEXT_UNAVAILABLE',
  CANCELLED: 'CANCELLED',
  BOT_REPLY_ENCRYPT_FAILED: 'BOT_REPLY_ENCRYPT_FAILED',
  BOT_FINALIZE_FAILED: 'BOT_FINALIZE_FAILED',
  TOOL_NOT_FOUND: 'TOOL_NOT_FOUND',
  TOOL_VALIDATION_ERROR: 'TOOL_VALIDATION_ERROR',
  TOOL_EXECUTION_ERROR: 'TOOL_EXECUTION_ERROR',
  TOOL_LOOP_LIMIT: 'TOOL_LOOP_LIMIT',
  AI_FEATURE_ERROR: 'AI_FEATURE_ERROR',
} as const;

export type KnownErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** 服务端统一错误响应体（REST 与 WS 同语义）。 */
export interface ApiErrorPayload {
  code: string;
  message: string;
  retryable?: boolean;
  retry_after_ms?: number;
  detail?: Record<string, unknown>;
}

export interface ApiErrorInit {
  status?: number;
  code?: string;
  retryable?: boolean;
  retryAfterMs?: number;
  detail?: Record<string, unknown>;
}

/** 前端统一的 API 错误类型（网络层/业务层都抛它，UI 只处理一种错误）。 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly detail?: Record<string, unknown>;

  constructor(message: string, init: ApiErrorInit = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = init.status ?? 0;
    this.code = init.code ?? 'UNKNOWN';
    this.retryable = init.retryable ?? false;
    this.retryAfterMs = init.retryAfterMs;
    this.detail = init.detail;
  }

  static fromPayload(payload: ApiErrorPayload, status = 0): ApiError {
    return new ApiError(payload.message, {
      status,
      code: payload.code,
      retryable: payload.retryable,
      retryAfterMs: payload.retry_after_ms,
      detail: payload.detail,
    });
  }
}

export function isApiErrorPayload(value: unknown): value is ApiErrorPayload {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.code === 'string' && typeof candidate.message === 'string';
}

export function assertNever(value: never): never {
  throw new Error(`unexpected value: ${String(value)}`);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** 生成客户端幂等 ID（消息发送的 client_msg_id 契约要求全局唯一）。 */
export function createClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString();
}
