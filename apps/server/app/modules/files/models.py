"""文件域 ORM 模型（M3-FILES）。

密文缓存模型
------------
- 服务端只保存**密文**（客户端 AES-256-GCM 加密后的字节）与传输所需的元数据，
  任何路径都不持有明文文件、不持有文件密钥；
- 物理对象按**密文 sha256 内容寻址**（`storage_key`）：不同用户上传同一份密文时
  只落盘一次（缓存命中），数据库按上传者分别记账，删除时按引用计数回收；
- `share_token_hash` 是分享能力令牌的哈希：令牌明文只在生成 / 轮换时返回一次，
  数据库泄漏也无法直接用它下载（对比见 `docs/protocol.md` 的分享地址约定）。
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    BigInteger,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, UTCDateTime


class FileObject(Base):
    __tablename__ = "files"
    __table_args__ = (
        Index("ix_files_owner_id_created_at", "owner_id", "created_at"),
        Index("ix_files_storage_key", "storage_key"),
        Index("ix_files_ciphertext_sha256", "ciphertext_sha256"),
        Index("ix_files_conversation_id_created_at", "conversation_id", "created_at"),
        Index("ix_files_message_id", "message_id"),
        UniqueConstraint("share_token_hash", name="uq_files_share_token_hash"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE", name="fk_files_owner_id_users"),
        nullable=False,
    )
    #: 所属会话（可空：兼容独立传输/历史数据；M3-FILES-CHAT）
    conversation_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey(
            "conversations.id",
            ondelete="SET NULL",
            name="fk_files_conversation_id_conversations",
        ),
        nullable=True,
    )
    #: 关联的消息 ID（可空；发送成功后可回填，用于把文件与消息对齐）
    message_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("messages.id", ondelete="SET NULL", name="fk_files_message_id_messages"),
        nullable=True,
    )
    #: 展示用文件名（明文元数据；正文本身始终是密文）
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    #: 客户端声明的原始 MIME（明文元数据，用于下载时回填 Content-Type）
    content_type: Mapped[str] = mapped_column(String(128), nullable=False)
    #: 密文字节数（不是明文字节数）
    size: Mapped[int] = mapped_column(BigInteger, nullable=False)
    #: 图片元数据（仅 `kind=image` 的文件有效；服务端仍不接触明文像素）
    image_width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    image_height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    #: 图片格式（小写扩展名：jpg/jpeg/png/gif/webp）
    image_format: Mapped[str | None] = mapped_column(String(16), nullable=True)
    #: 密文 sha256（hex），同时作为内容寻址 key 与完整性校验值
    ciphertext_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    #: 物理对象 key（形如 objects/ab/cd/<sha256>）
    storage_key: Mapped[str] = mapped_column(String(255), nullable=False)
    #: 分享能力令牌的 sha256（hex）
    share_token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), nullable=False, server_default=func.now()
    )
    #: 服务端缓存到期时间（None 表示不自动过期，靠用户删除）
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
