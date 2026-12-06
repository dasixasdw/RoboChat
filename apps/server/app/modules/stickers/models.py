"""个人表情包 ORM 模型。

表情包记录只保存「账号 → 源图片 → 该账号拥有的密文文件」的绑定关系；
图片像素/密钥仍按仓库 E2EE 约定留在客户端，服务端不接触明文。
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import BigInteger, ForeignKey, Index, String, UniqueConstraint, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, UTCDateTime


class Sticker(Base):
    __tablename__ = "stickers"
    __table_args__ = (
        UniqueConstraint("account_id", "source_file_id", name="uq_stickers_account_source_file"),
        Index("ix_stickers_account_id_created_at", "account_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    #: 归属账号（服务端唯一信任的隔离键；接口不信任客户端传入的 userId）
    account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE", name="fk_stickers_account_id_users"),
        nullable=False,
    )
    #: 来源图片文件（原始消息依赖的 FileObject）
    source_file_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey(
            "files.id",
            ondelete="SET NULL",
            name="fk_stickers_source_file_id_files",
        ),
        nullable=True,
    )
    #: 表情包专属密文文件（account_id 所有，独立于源文件行）
    file_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("files.id", ondelete="SET NULL", name="fk_stickers_file_id_files"),
        nullable=True,
    )
    #: 可选：来源消息（审计/回跳用；撤回/删除消息不影响表情包）
    source_message_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey(
            "messages.id",
            ondelete="SET NULL",
            name="fk_stickers_source_message_id_messages",
        ),
        nullable=True,
    )
    width: Mapped[int | None] = mapped_column(nullable=True)
    height: Mapped[int | None] = mapped_column(nullable=True)
    format: Mapped[str | None] = mapped_column(String(16), nullable=True)
    size: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0, server_default="0")
    #: active | deleted（删除只软删绑定，不动原图/原消息/表情包专属密文）
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="active", server_default="active"
    )
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), nullable=False, server_default=func.now()
    )


__all__ = ["Sticker"]
