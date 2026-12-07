"""Bot 域的对外数据结构（参与 OpenAPI 契约导出）。

隐私边界：任何对外 schema 都**不得**包含私钥 seed、加密后的 seed 或主密钥相关字段。
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator

#: 工具名（与 `AIToolFunction.name` 的长度约束保持一致）
ToolName = Annotated[str, Field(min_length=1, max_length=64)]
#: 头像地址最大长度（兼容 https URL 与客户端压缩后的 128×128 data:image/* base64）
_MAX_AVATAR_URL_LEN = 131_072
_ALLOWED_DATA_IMAGE_PREFIXES = (
    "data:image/png;base64,",
    "data:image/jpeg;base64,",
    "data:image/jpg;base64,",
    "data:image/webp;base64,",
    "data:image/gif;base64,",
    "data:image/svg+xml;",
)


def _validate_avatar_url(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    lower = cleaned.lower()
    if lower.startswith(("https://", "http://")) or lower.startswith(_ALLOWED_DATA_IMAGE_PREFIXES):
        return cleaned
    msg = "头像仅支持 https:// 图片链接或本地选择的图片（PNG/JPEG/WebP/GIF）"
    raise ValueError(msg)


class BotCreateRequest(BaseModel):
    """创建 Bot（当前用户为 owner，创建时服务端生成 ML-KEM 密钥）。"""

    name: str = Field(min_length=1, max_length=64, description="展示名")
    avatar_url: str | None = Field(default=None, max_length=_MAX_AVATAR_URL_LEN)
    description: str | None = Field(default=None, max_length=256)
    provider: str | None = Field(
        default=None, max_length=32, description="AI provider（M2-AI 使用）"
    )
    model: str | None = Field(default=None, max_length=128, description="模型名")
    system_prompt: str | None = Field(default=None, max_length=16384)
    params: dict[str, Any] = Field(default_factory=dict, description="采样参数（temperature 等）")
    enabled: bool = Field(default=True, description="是否启用")
    #: 允许调用的工具名列表（allowlist）；Worker 只允许执行这些已注册工具
    tools: list[ToolName] | None = Field(default=None, max_length=64)
    #: Bot 自身 provider API Key（服务端加密存储，永不返回）
    api_key: SecretStr | None = Field(default=None, max_length=512)

    @field_validator("avatar_url")
    @classmethod
    def _check_avatar_url(cls, value: str | None) -> str | None:
        return _validate_avatar_url(value)


class BotUpdateRequest(BaseModel):
    """更新 Bot 配置（全部可选；api_key/tools 单独处理，不落明文）。"""

    name: str | None = Field(default=None, min_length=1, max_length=64)
    avatar_url: str | None = Field(default=None, max_length=_MAX_AVATAR_URL_LEN)
    description: str | None = Field(default=None, max_length=256)
    provider: str | None = Field(default=None, max_length=32)
    model: str | None = Field(default=None, max_length=128)
    system_prompt: str | None = Field(default=None, max_length=16384)
    params: dict[str, Any] | None = Field(default=None)
    enabled: bool | None = Field(default=None)
    #: 允许调用的工具名列表（allowlist）；显式传入以更新（空列表清空）
    tools: list[ToolName] | None = Field(default=None, max_length=64)
    #: Bot 自身 provider API Key（服务端加密存储，永不返回；空串清空）
    api_key: SecretStr | None = Field(default=None, max_length=512)

    @field_validator("avatar_url")
    @classmethod
    def _check_avatar_url(cls, value: str | None) -> str | None:
        return _validate_avatar_url(value)


class BotOut(BaseModel):
    """Bot 详情（owner 视角；不含任何密钥材料）。"""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    owner_id: uuid.UUID
    name: str
    avatar_url: str | None = None
    description: str | None = None
    provider: str | None = None
    model: str | None = None
    system_prompt: str | None = None
    params: dict[str, Any] = Field(default_factory=dict)
    tools: list[str] = Field(default_factory=list)
    enabled: bool
    created_at: datetime
    updated_at: datetime


class BotListOut(BaseModel):
    items: list[BotOut]
    total: int


class BotPublicKeyOut(BaseModel):
    """Bot 当前公钥包（供客户端给 Bot 发加密消息前拉取）。"""

    bot_id: uuid.UUID
    public_key: str = Field(description="多算法公钥包 JSON（{v:1, keys:{...}}）")
    algorithm: str = Field(description="MULTI（含 ML-KEM-768 / 1024）")
    version: int = Field(description="当前密钥版本号")


class BotBindRequest(BaseModel):
    """把 Bot 绑定到会话时的可选配置。"""

    trigger: Literal["mention", "all", "command"] = Field(
        default="mention", description="触发策略：@bot / 全量 / 指令"
    )


__all__ = [
    "BotBindRequest",
    "BotCreateRequest",
    "BotListOut",
    "BotOut",
    "BotPublicKeyOut",
    "BotUpdateRequest",
]
