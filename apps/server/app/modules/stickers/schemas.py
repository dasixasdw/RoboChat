"""个人表情包对外数据结构（参与 OpenAPI 契约导出）。"""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class StickerCreateRequest(BaseModel):
    source_file_id: uuid.UUID = Field(description="源图片文件 ID（当前用户可访问的图片）")
    source_message_id: uuid.UUID | None = Field(default=None, description="可选：来源消息 ID")


class StickerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    account_id: uuid.UUID
    source_file_id: uuid.UUID | None
    file_id: uuid.UUID | None = Field(description="当前账号的表情包密文文件 ID")
    source_message_id: uuid.UUID | None
    width: int | None
    height: int | None
    format: str | None
    size: int
    created_at: datetime


class StickerListOut(BaseModel):
    items: list[StickerOut]
    total: int
    limit: int
