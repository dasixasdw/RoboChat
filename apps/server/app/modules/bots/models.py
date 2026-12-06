"""Bot 域 ORM 模型（M2-BOT）。

- `bots`：Bot 定义；`id` 同时是该 Bot 的 Principal ID，`owner_id` 是创建者。
- `bot_keys`：Bot 的**密钥版本**。公钥包明文存储（供客户端 E2EE 加密），私钥 seed
  由 `BotKeyService` 用服务端主密钥 AES-256-GCM 加密后存储，**永不落明文**；
  轮换时旧版本保留（`is_active=False`），继续用于解密历史消息。

AI 运行记录（`ai_runs`）由 `app.modules.ai` 统一持有，见 `app.modules.ai.models.AIRun`。
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, JSONType, UTCDateTime


class Bot(Base):
    __tablename__ = "bots"
    __table_args__ = (Index("ix_bots_owner_id", "owner_id"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE", name="fk_bots_owner_id_users"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    avatar_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    description: Mapped[str | None] = mapped_column(String(256), nullable=True)
    #: AI 配置（provider/model/system_prompt/params 供统一 Worker 组装 BotSpec）
    provider: Mapped[str | None] = mapped_column(String(32), nullable=True)
    model: Mapped[str | None] = mapped_column(String(128), nullable=True)
    system_prompt: Mapped[str | None] = mapped_column(Text, nullable=True)
    params: Mapped[dict[str, object]] = mapped_column(
        JSONType, nullable=False, default=dict, server_default="{}"
    )
    #: 允许调用的工具名列表（allowlist；存工具名，由 Worker 解析为注册表）
    tools: Mapped[list[str]] = mapped_column(
        JSONType, nullable=False, default=list, server_default="[]"
    )
    #: Bot 自身 provider API Key 的 AES-256-GCM 密文（None 表示用全局 key）
    api_key_ciphertext: Mapped[str | None] = mapped_column(Text, nullable=True)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class BotKey(Base):
    __tablename__ = "bot_keys"
    __table_args__ = (
        UniqueConstraint("bot_id", "version", name="uq_bot_keys_bot_id_version"),
        Index("ix_bot_keys_bot_id", "bot_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    bot_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bots.id", ondelete="CASCADE", name="fk_bot_keys_bot_id_bots"),
        nullable=False,
    )
    #: 版本号（每个 Bot 内单调递增，1 起）
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    #: 多算法公钥包 `{"v":1,"keys":{"ml-kem-768":...,"ml-kem-1024":...}}`（明文，非机密）
    public_key_bundle: Mapped[str] = mapped_column(Text, nullable=False)
    #: 加密后的 768 seed：base64(nonce 12B || ciphertext)；AAD 绑定 bot_id/version/kem_id
    encrypted_seed_768: Mapped[str] = mapped_column(Text, nullable=False)
    #: 加密后的 1024 seed
    encrypted_seed_1024: Mapped[str] = mapped_column(Text, nullable=False)
    #: 是否为当前加密用密钥版本（轮换后旧版本置 false，仍保留用于解密历史）
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), nullable=False, server_default=func.now()
    )


__all__ = ["Bot", "BotKey"]
