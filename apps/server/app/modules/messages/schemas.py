"""消息域对外数据结构（参与 OpenAPI 契约导出）。

隐私边界（本模块最重要的一条约定）
----------------------------------
`content` **只承载客户端加密后的信封**，服务端不解密、不建全文索引、不落明文：

    {"v":1,"alg":"P256-ECDH-HKDF-SHA256+A256GCM",
     "body":{"iv":"...","ct":"..."},
     "keys":{"<接收者用户ID>":{"epk":"...","iv":"...","ct":"..."}}}

v2（KEM 信封，ML-KEM / PolarLAC 等）：
    {"v":2,"alg":"ML-KEM-768+HKDF-SHA256+AES-256-GCM",
     "body":{"iv":"...","ct":"..."},
     "keys":{"<接收者用户ID>":{"kem_ct":"...","iv":"...","ct":"..."}}}

由此带来的取舍（写进报告要说明）：
- 服务端**无法**做内容检索/敏感词过滤，这些能力只能在客户端实现；
- 撤回只清空 `content` 并置 `status=recalled`，历史密文不再保留；
- `kind` 只表达消息类别，不泄露正文。
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

#: 单条消息信封序列化上限（防止超大 JSON 打爆存储与带宽）
MAX_CONTENT_BYTES = 256 * 1024
#: 接收者数量上限
MAX_RECIPIENTS = 256

MessageKind = Literal["text", "system", "file", "image"]


class Mention(BaseModel):
    """消息中 @ 提及的主体（明文元数据，供服务端 Bot 触发判定；正文仍是密文）。

    `kind` 区分「普通提及」与「指令」：二者都是明文元数据、与密文正文无关；
    客户端在加密前从明文输入识别（`@` 或 `/`），服务端不解密、不解析正文。
    """

    principal_type: Literal["user", "bot"]
    principal_id: uuid.UUID
    kind: Literal["mention", "command"] = "mention"


class CipherEnvelope(BaseModel):
    """客户端加密信封：服务端只校验结构，不具备解密能力。

    - `v=1`：经典 P-256 ECDH 信封（每个接收者带 `epk`）；
    - `v=2`：KEM 信封（ML-KEM / PolarLAC 等，每个接收者带 `kem_ct`）。
    """

    model_config = ConfigDict(extra="forbid")

    v: Literal[1, 2] = Field(default=1, description="信封版本（1=ECDH，2=KEM）")
    alg: str = Field(min_length=3, max_length=64, description="加密算法标识")
    body: dict[str, str] = Field(description="密文正文 {iv, ct}（base64）")
    keys: dict[str, dict[str, str]] = Field(
        description="按接收者分发的被包装密钥；v1 使用 epk，v2 使用 kem_ct"
    )

    @model_validator(mode="after")
    def _check_shape(self) -> CipherEnvelope:
        if self.v == 0:
            # 明文模式（用户关闭 E2EE）：服务端仍然只做原样存储，不做内容解析。
            if "text" not in self.body:
                raise ValueError("明文信封必须包含 body.text")
            return self
        if "iv" not in self.body or "ct" not in self.body:
            msg = "body 必须包含 iv 与 ct"
            raise ValueError(msg)
        if not self.keys:
            msg = "keys 不能为空（至少要给一个接收者）"
            raise ValueError(msg)
        if len(self.keys) > MAX_RECIPIENTS:
            msg = f"接收者数量超过上限 {MAX_RECIPIENTS}"
            raise ValueError(msg)
        required = {"epk", "iv", "ct"} if self.v == 1 else {"kem_ct", "iv", "ct"}
        missing = "/".join(sorted(required))
        for recipient, wrapped in self.keys.items():
            if not recipient or not isinstance(wrapped, dict):
                msg = "keys 的键必须是接收者标识，值必须是对象"
                raise ValueError(msg)
            if not required <= set(wrapped):
                msg = f"接收者 {recipient} 的密钥缺少 {missing}"
                raise ValueError(msg)
        return self


class MessageSendRequest(BaseModel):
    """发送消息（明文在客户端加密，服务端只见信封）。"""

    client_msg_id: str | None = Field(
        default=None, max_length=64, description="客户端幂等 ID；重复发送只入库一次"
    )
    kind: MessageKind = "text"
    content: CipherEnvelope = Field(description="端到端加密信封")
    reply_to_message_id: uuid.UUID | None = Field(default=None, description="引用回复的消息 ID")
    mentions: list[Mention] = Field(
        default_factory=list, description="@ 提及的主体（Bot 触发判定用）"
    )

    @field_validator("content")
    @classmethod
    def _check_size(cls, value: CipherEnvelope) -> CipherEnvelope:
        serialized = json.dumps(value.model_dump(), ensure_ascii=False).encode()
        if len(serialized) > MAX_CONTENT_BYTES:
            msg = f"消息体超过上限 {MAX_CONTENT_BYTES} 字节"
            raise ValueError(msg)
        return value


class MessageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    conversation_id: uuid.UUID
    seq: int
    sender_type: str
    sender_id: uuid.UUID
    sender_display_name: str = Field(
        default="", description="发送时的展示名快照（历史消息可能在迁移前为空）"
    )
    sender_avatar_url: str | None = Field(default=None, description="发送时的头像快照")
    kind: str
    content: dict[str, Any] = Field(description="加密信封；撤回后为空对象")
    status: str
    client_msg_id: str | None = None
    reply_to_message_id: uuid.UUID | None = None
    created_at: datetime
    edited_at: datetime | None = None
    deleted_at: datetime | None = None


class MessagePageOut(BaseModel):
    """历史分页 / 离线补拉结果。

    - 传 `before_seq`：更早的消息（倒序取、返回升序）
    - 传 `after_seq`：更新的消息（升序，离线补拉用）
    """

    items: list[MessageOut]
    has_more: bool
    latest_seq: int = Field(description="会话当前最大 seq，客户端据此判断是否落后")
    next_before_seq: int | None = Field(default=None, description="继续往前翻页时应传的 before_seq")
