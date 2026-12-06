"""文件域对外数据结构（参与 OpenAPI 契约导出）。

隐私约定
--------
本模块的结构体只描述**密文**与传输元数据：

- `size` / `ciphertext_sha256` 都是密文的尺寸与摘要，服务端不做明文校验；
- `filename` / `content_type` 是明文元数据（列表与下载头需要），
  正文与文件密钥永远不经过服务端；
- `share_token` 是「持有即可下载」的能力令牌，只在创建/轮换时返回。
"""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class FileOut(BaseModel):
    """文件元数据（不含密文本体）。"""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    owner_id: uuid.UUID
    filename: str
    content_type: str
    size: int = Field(description="密文字节数")
    ciphertext_sha256: str = Field(description="密文 sha256（hex），可用于客户端完整性校验")
    created_at: datetime
    expires_at: datetime | None = Field(default=None, description="服务端缓存到期时间（空=不过期）")
    conversation_id: uuid.UUID | None = Field(
        default=None, description="所属会话（会话内文件；独立传输为空）"
    )
    message_id: uuid.UUID | None = Field(
        default=None, description="关联消息 ID（发送成功后可回填）"
    )
    image_width: int | None = Field(default=None, description="图片宽度（像素；仅图片文件）")
    image_height: int | None = Field(default=None, description="图片高度（像素；仅图片文件）")
    image_format: str | None = Field(default=None, description="图片格式（小写扩展名；仅图片文件）")


class FileUploadOut(BaseModel):
    """上传结果：元数据 + 分享令牌 + 是否命中服务端密文缓存。"""

    file: FileOut
    share_token: str = Field(description="分享能力令牌；服务端只存哈希，丢失后需轮换")
    cached: bool = Field(description="命中密文缓存（同一 sha256 已存在，本次未重复落盘）")


class FileListOut(BaseModel):
    """当前用户的文件列表与配额用量。"""

    items: list[FileOut]
    total_bytes: int = Field(description="已占用密文字节数")
    quota_bytes: int = Field(description="配额上限（字节）")


class FileLinkRequest(BaseModel):
    """把文件关联到一条消息（发送成功后回填）。"""

    message_id: uuid.UUID


class FileShareOut(BaseModel):
    """轮换分享令牌的结果（旧地址立即失效）。"""

    file_id: uuid.UUID
    share_token: str
