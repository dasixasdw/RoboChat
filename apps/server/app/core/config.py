"""应用配置：pydantic-settings 从环境变量 / .env 读取。

所有可部署差异（数据库、Redis、密钥、开关）都必须收敛到这里，
业务代码通过 `get_settings()` 或 FastAPI 依赖注入获取，禁止散落 os.environ。
"""

from __future__ import annotations

import base64
import json
import logging
from functools import lru_cache
from typing import Annotated, Any, Literal
from urllib.parse import urlparse

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

_LOG_LEVELS = {"CRITICAL", "ERROR", "WARNING", "INFO", "DEBUG"}


class Settings(BaseSettings):
    """服务端配置。环境变量名不区分大小写，例如 `JWT_SECRET`、`DATABASE_URL`。"""

    model_config = SettingsConfigDict(
        env_file=(".env",),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
        validate_default=True,
    )

    # --- 应用 ---
    app_name: str = "RoboChat"
    app_version: str = "1.1.6"
    environment: Literal["dev", "test", "staging", "prod"] = "dev"
    debug: bool = False
    api_prefix: str = "/api/v1"
    host: str = "127.0.0.1"
    port: int = 8000

    # --- 跨域：Tauri dev server 使用 127.0.0.1:1420，正式包为 tauri://localhost ---
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: [
            "http://127.0.0.1:1420",
            "http://localhost:1420",
            "tauri://localhost",
            "http://tauri.localhost",
        ]
    )

    # --- 数据库 ---
    database_url: str = "postgresql+asyncpg://robochat:robochat@127.0.0.1:5432/robochat"
    database_echo: bool = False
    database_pool_size: int = 10
    database_max_overflow: int = 20
    # 仅开发便捷开关：启动时按 ORM 模型自动建表（生产禁止，必须走 Alembic）
    auto_create_tables: bool = False

    # --- Redis（为空表示禁用：本地无 Redis 时服务仍可启动，仅降级） ---
    redis_url: str | None = "redis://127.0.0.1:6379/0"
    redis_pool_size: int = 10

    # --- 认证 ---
    jwt_secret: str = "dev-insecure-secret-change-me-0123456789abcdef"
    jwt_algorithm: str = "HS256"
    access_token_ttl_minutes: int = 15
    refresh_token_ttl_days: int = 30
    single_device_login: bool = True

    # --- 消息 ---
    #: 消息可撤回时限（秒）；超时后只能由 owner/admin 处理
    message_recall_window_seconds: int = 120

    # --- 文件传输（M3-FILES） ---
    #: 密文存储根目录（本地磁盘实现；生产可挂载独立卷，后续切 S3/MinIO）
    files_storage_root: str = "storage"

    # --- root 管理员（首次启动自动创建，初始密码写入本地文件） ---
    root_seed_enabled: bool = True
    root_username: str = "root"
    # 默认写到 FILES_STORAGE_ROOT 的上一级（容器内 /data/root-initial-password）
    root_password_file: str | None = None
    #: 单次上传的密文上限（字节）
    files_max_bytes: int = Field(default=32 * 1024 * 1024, gt=0)
    #: 单用户密文配额（字节）
    files_user_quota_bytes: int = Field(default=512 * 1024 * 1024, gt=0)
    #: 全局密文存储水位（字节；0=不限制）。超过后拒绝新上传，避免磁盘写满（M3-FILES-5）
    files_disk_high_watermark_bytes: int = Field(default=0, ge=0)
    #: 过期文件后台清理周期（秒；0=不启动）。单轮最多清理 files_cleanup_batch_size 条
    files_cleanup_interval_seconds: int = Field(default=0, ge=0)
    files_cleanup_batch_size: int = Field(default=200, ge=1, le=1000)
    #: 服务端密文缓存保留天数（0=不过期，靠用户主动删除）
    files_retention_days: int = Field(default=0, ge=0)
    #: 图片消息（密文）单次上传上限（字节）
    image_max_bytes: int = Field(default=10 * 1024 * 1024, gt=0)
    #: 图片格式白名单（小写扩展名，逗号分隔）
    image_allowed_formats: str = "jpg,jpeg,png,gif,webp"
    #: 图片最大宽/高（像素）
    image_max_dimension: int = Field(default=8192, ge=1, le=32768)

    # --- 个人表情包 ---
    #: 单账号表情包数量上限
    sticker_max_per_account: int = Field(default=200, ge=1, le=5000)

    # --- 用量与配额（M3-USAGE） ---
    #: 每用户每月可消耗的 AI token 上限（UTC 自然月）；0 表示不限制
    usage_monthly_token_quota: int = Field(default=1_000_000, ge=0)

    # --- AI（OpenAI-compatible Chat Completions） ---
    #: Provider 根地址；实际请求 `{base}/chat/completions`。
    #: OpenAI / DeepSeek / Qwen / vLLM 等兼容服务均可通过该配置接入。
    ai_api_base_url: str = "https://api.openai.com/v1"
    #: 用户未显式选择模型时使用的默认模型。
    ai_default_model: str = "gpt-4o-mini"
    #: 单次模型请求总超时（秒）。
    ai_request_timeout_seconds: float = Field(default=60.0, gt=0, le=300)
    #: 单次对话最多携带的消息数（服务端二次保护）。
    ai_max_messages: int = Field(default=100, ge=1, le=200)
    #: 默认 Provider；`openai-compatible` 覆盖 OpenAI/DeepSeek/Qwen/vLLM。
    ai_provider: Literal["openai-compatible", "ollama"] = "openai-compatible"
    #: Ollama 的 OpenAI-compatible 入口与默认模型。
    ai_ollama_base_url: str = "http://127.0.0.1:11434/v1"
    ai_ollama_model: str = "llama3.2"
    #: 主 Provider 在产生首个 token 前失败时，是否自动尝试本地 Ollama。
    ai_fallback_to_ollama: bool = False
    #: AI 运行输入和用户 SK 的临时落库加密密钥；为空时从 JWT_SECRET 派生。
    ai_run_encryption_key: SecretStr | None = None
    #: 上下文组装上限（条数与总字符数；token 窗口由 Provider 进一步约束）。
    ai_context_max_messages: int = Field(default=20, ge=1, le=100)
    ai_context_max_chars: int = Field(default=32_000, ge=1_000, le=500_000)
    #: 一次工具调用循环最多允许的“模型 → 工具”轮数
    ai_tool_max_rounds: int = Field(default=8, ge=1, le=32)
    #: 单次 AI Run 的硬超时、首个 token 超时、流中间空闲超时（秒）。
    ai_run_timeout_seconds: float = Field(default=90.0, gt=0, le=600)
    ai_first_token_timeout_seconds: float = Field(default=30.0, gt=0, le=300)
    ai_stream_idle_timeout_seconds: float = Field(default=30.0, gt=0, le=300)
    #: Provider 自动重试上限（不含人工重试）。
    ai_run_max_attempts: int = Field(default=3, ge=1, le=10)
    #: 内联 AI Worker 开关；关闭后 API 仍可创建 queued run，由独立 worker 消费。
    ai_worker_enabled: bool = True
    ai_worker_poll_seconds: float = Field(default=0.5, gt=0, le=60)
    # --- 在线状态（M2-PRES）---
    presence_enabled: bool = True
    #: 在线状态 TTL：连接期间心跳续期；断线后最多这么久变为离线
    presence_ttl_seconds: int = Field(default=60, ge=5, le=3600)
    #: 最近一次在线时间的保留时长（离线展示「最后在线」）
    presence_last_seen_ttl_seconds: int = Field(default=7 * 24 * 60 * 60, ge=60)

    # --- Bot 运行（M2-AI 为 M2-BOT 提供的接入能力）---
    #: Bot 专用 Run 入口的内部令牌；为空表示该入口关闭（fail-closed）
    ai_bot_internal_token: SecretStr | None = None
    #: 已废弃（保留兼容）：Bot 始终由服务端定稿，该开关不再影响行为
    ai_bot_auto_finalize: bool = True
    #: 创建 Bot 运行时是否要求 Bot 是该会话的活跃成员（M2-BOT 绑定后才有成员行）。
    #: 默认开启：单靠内部令牌不足以防止对任意会话发起 Bot 运行。
    ai_bot_require_conversation_membership: bool = True
    #: 服务端持有的 OpenAI 兼容 Provider API Key（Bot 运行使用；不返回客户端/写日志）
    ai_provider_api_key: str | None = None

    # --- Bot 密钥托管（M2-BOT） ---
    #: 服务端主密钥（base64 编码的 32 字节），用于加密 Bot 私钥 seed；
    #: 未配置时 Bot 密钥托管/解密会安全失败（不崩溃、不降级为明文）。
    bot_master_key: str | None = None

    # --- Bot 扩展装载（Plugins / Skills / MCP） ---
    #: 服务端本地扩展根目录（包含 skills/、plugins/、mcp.json、mcp/）
    bot_extensions_dir: str = "extensions"
    #: 是否允许执行本地 stdio MCP 子进程
    bot_mcp_stdio_enabled: bool = True
    #: 是否允许普通用户在 Bot 配置中提交自定义 stdio MCP 命令（管理员与服务端目录默认允许）
    bot_mcp_allow_user_stdio: bool = False
    #: 允许通过 stdio 启动的可执行程序白名单（仅校验可执行文件 basename，禁止 shell 解释）
    bot_mcp_stdio_allowlist: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: [
            "npx",
            "uvx",
            "uv",
            "node",
            "python",
            "python3",
            "mcp-server",
        ]
    )
    #: 单次 MCP 握手 / 列表 / 调用的最大超时（秒）
    bot_mcp_max_timeout_seconds: float = Field(default=30.0, gt=0, le=120)
    #: 是否允许 HTTP/SSE MCP 访问本机 / 内网地址（自托管默认允许）
    bot_mcp_allow_private_urls: bool = True

    # --- 实时通信 ---
    ws_handshake_timeout_seconds: float = 5.0
    ws_max_message_bytes: int = 16 * 1024
    #: 单用户最大并发 WS 连接数（超出直接拒绝新连接）
    ws_max_connections_per_user: int = Field(default=5, ge=1, le=100)
    #: 单连接每秒最大入站事件数（超出返回 RATE_LIMITED，不处理该帧）
    ws_max_events_per_second: int = Field(default=30, ge=1, le=1000)
    #: 单条 WS 发送超时（慢消费者会被断开，避免拖垮广播）
    ws_send_timeout_seconds: float = Field(default=5.0, gt=0, le=60)
    #: typing.start 的最小间隔（毫秒）：与 docs/protocol.md「节流 ≥1s」一致
    ws_typing_min_interval_ms: int = 1000

    # --- 自定义 TCP Socket 传输（B 路线） ---
    #: 是否启用 TCP 网关（桌面端走 TCP；关闭则仅保留 WebSocket）
    tcp_enabled: bool = True
    #: TCP 监听地址/端口；默认仅绑定本机避免明文暴露全网卡，容器内通过 TCP_HOST=0.0.0.0 覆盖
    tcp_host: str = "127.0.0.1"
    tcp_port: int = Field(default=8001, ge=0, le=65535)
    #: 单帧最大字节数（解压后同样校验，防止压缩炸弹）
    tcp_max_frame_bytes: int = Field(default=2 * 1024 * 1024, ge=1024, le=16 * 1024 * 1024)
    #: 帧负载达到该字节数时尝试 zlib 压缩（0=禁用）
    tcp_compress_min_bytes: int = Field(default=1024, ge=0, le=1024 * 1024)
    tcp_compress_level: int = Field(default=6, ge=0, le=9)
    #: TCP 是否由 TLS 终结层（Go sidecar / Caddy）对外提供；只影响可视化展示
    tcp_tls_terminated: bool = False

    # --- 增量同步（M1-SYNC） ---
    #: 同步游标有效期（秒）：超过后 /sync/after 返回 full_resync_required
    sync_cursor_ttl_seconds: int = 7 * 24 * 60 * 60
    #: 每个会话单次补拉的消息上限（请求 limit 不能超过 100）
    sync_messages_per_conversation: int = 50
    #: 单次 /sync/after 返回的消息总数上限（跨会话）
    sync_max_total_messages: int = 300
    #: 会话数超过该值时 /sync/after 要求全量重建（M1 单机规模）
    sync_max_conversations: int = 200

    # --- 限流（M3-OPS-1；阈值 0 表示该分类不限制） ---
    rate_limit_enabled: bool = True
    rate_limit_window_seconds: int = Field(default=60, ge=1)
    #: 单标识（用户/Token 或 IP）每窗口的常规 API 请求上限
    rate_limit_requests: int = Field(default=300, ge=0)
    #: 认证类接口（登录/注册/刷新）更严格的阈值
    rate_limit_auth_requests: int = Field(default=20, ge=0)
    #: 非文件上传接口的请求体上限（字节）；文件上传按 files_max_bytes 单独判断
    http_max_body_bytes: int = Field(default=1024 * 1024, ge=0)

    # --- 日志 ---
    log_level: str = "INFO"
    log_json: bool = True

    @field_validator("cors_origins", "bot_mcp_stdio_allowlist", mode="before")
    @classmethod
    def _split_cors_origins(cls, value: Any) -> Any:
        """支持 `ENV=a,b` 与 JSON 数组两种写法。"""
        if isinstance(value, str):
            stripped = value.strip()
            if stripped.startswith("["):
                return json.loads(stripped)
            return [item.strip() for item in stripped.split(",") if item.strip()]
        return value

    @field_validator("jwt_secret")
    @classmethod
    def _validate_jwt_secret(cls, value: str) -> str:
        if len(value) < 32:
            msg = "JWT_SECRET 长度至少 32 位（HS256 要求足够熵）"
            raise ValueError(msg)
        return value

    @field_validator("log_level")
    @classmethod
    def _validate_log_level(cls, value: str) -> str:
        normalized = value.upper()
        if normalized not in _LOG_LEVELS:
            msg = f"invalid log level: {value}"
            raise ValueError(msg)
        return normalized

    @field_validator("redis_url", mode="before")
    @classmethod
    def _normalize_redis_url(cls, value: Any) -> Any:
        """空串或 `disabled/off/none/false` 表示禁用 Redis（单实例降级模式）。"""
        if isinstance(value, str):
            normalized = value.strip().lower()
            if normalized in {"", "off", "none", "false", "disabled"}:
                return None
        return value

    @field_validator("ai_api_base_url", "ai_ollama_base_url")
    @classmethod
    def _validate_ai_base_url(cls, value: str) -> str:
        normalized = value.strip().rstrip("/")
        parsed = urlparse(normalized)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            msg = "AI Provider 地址必须是有效的 http(s) URL"
            raise ValueError(msg)
        if parsed.query or parsed.fragment:
            msg = "AI Provider 地址不能包含 query 或 fragment"
            raise ValueError(msg)
        # 远端 Provider 必须 HTTPS；仅 loopback 允许 HTTP（本地 Ollama 等）
        host = (parsed.hostname or "").lower()
        loopback = {"127.0.0.1", "localhost", "::1"}
        if parsed.scheme == "http" and host not in loopback:
            msg = "远端 AI Provider 必须使用 HTTPS（仅 loopback 允许 HTTP）"
            raise ValueError(msg)
        return normalized

    @field_validator("bot_master_key")
    @classmethod
    def _validate_bot_master_key(cls, value: str | None) -> str | None:
        if value is None or value.strip() == "":
            return None
        try:
            raw = base64.b64decode(value, validate=True)
        except Exception as exc:
            msg = "BOT_MASTER_KEY 必须是 base64 编码的 32 字节密钥"
            raise ValueError(msg) from exc
        if len(raw) != 32:
            msg = "BOT_MASTER_KEY 必须解码为 32 字节"
            raise ValueError(msg)
        return value

    @property
    def bot_master_key_bytes(self) -> bytes | None:
        """Bot 主密钥的 32 字节形式；未配置时为 None。"""
        if not self.bot_master_key:
            return None
        return base64.b64decode(self.bot_master_key)

    @property
    def log_level_int(self) -> int:
        return getattr(logging, self.log_level)

    @property
    def is_production(self) -> bool:
        return self.environment in {"staging", "prod"}

    def model_post_init(self, __context: Any) -> None:
        if (
            self.is_production
            and self.jwt_secret == "dev-insecure-secret-change-me-0123456789abcdef"
        ):
            msg = "JWT_SECRET 必须在生产环境显式配置"
            raise ValueError(msg)
        if self.is_production and self.ai_run_encryption_key is None:
            msg = "生产环境必须显式配置 AI_RUN_ENCRYPTION_KEY（不要复用 JWT_SECRET）"
            raise ValueError(msg)
        if self.is_production and self.auto_create_tables:
            msg = "AUTO_CREATE_TABLES 仅允许开发/测试环境使用（生产必须走 Alembic）"
            raise ValueError(msg)


@lru_cache
def get_settings() -> Settings:
    """进程级单例配置。测试中通过显式传入 Settings 覆盖。"""
    return Settings()
