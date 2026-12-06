"""用户资料的对外数据结构（参与 OpenAPI 契约导出）。"""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class UserOut(BaseModel):
    """当前登录用户 / 成员详情（不包含敏感字段）。"""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    username: str
    display_name: str
    avatar_url: str | None = None
    bio: str | None = None
    status: str
    is_superuser: bool = False
    created_at: datetime


class UserPublic(BaseModel):
    """其他用户可见的公开信息（会话参与者、搜索/批量资料）。"""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    username: str
    display_name: str
    avatar_url: str | None = None
    bio: str | None = None


class UserBatchRequest(BaseModel):
    """批量拉取用户公开资料（UI 渲染会话成员/消息发送者用）。"""

    user_ids: list[uuid.UUID] = Field(min_length=1, max_length=100)


class UpdateProfileRequest(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=64)
    avatar_url: str | None = Field(default=None, max_length=2048)
    bio: str | None = Field(default=None, max_length=256)


class UpdatePublicKeyRequest(BaseModel):
    """上报当前设备公钥（用于别人给你发加密消息）。私钥绝不提交到服务端。

    多算法场景（ML-KEM + PolarLAC 等）把公钥包序列化成 JSON 字符串提交，
    `algorithm` 可填 `MULTI`；服务端只存储与分发，不解析算法细节。
    """

    public_key: str = Field(
        min_length=32, max_length=16384, description="base64 公钥或 JSON 公钥包"
    )
    algorithm: str = Field(min_length=3, max_length=32, description="如 P-256 / ML-KEM-768 / MULTI")


class PublicKeyOut(BaseModel):
    """公开密钥查询结果。"""

    user_id: uuid.UUID
    public_key: str
    algorithm: str
