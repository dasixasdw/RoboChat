"""文件域业务逻辑：密文上传（内容寻址缓存）、下载鉴权、配额与分享令牌。

设计要点
--------
1. **只存密文**：`data` 是客户端 AES-256-GCM 加密后的字节；服务端校验摘要、
   计算 sha256 做内容寻址，不具备解密能力，也不保存文件密钥。
2. **缓存复用**：物理对象 key 由密文 sha256 决定，同一份密文只落盘一次
   （`cached=True` 表示命中缓存），删除时按引用计数回收。
3. **能力令牌**：分享地址里的 `s` 参数是「持有即可下载」的令牌，服务端只存哈希；
   持有者无需登录即可取回密文，但没有令牌的已登录用户也拿不到（fail-closed）。
4. **配额**：按上传者累计密文字节数计算，超出直接 413（`QUOTA_EXCEEDED`）。
"""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING

import structlog
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import (
    AppError,
    ErrorCode,
    ForbiddenError,
    NotFoundError,
    PayloadTooLargeError,
    ValidationError,
)
from app.core.storage import StorageProvider
from app.modules.conversations import ConversationService
from app.modules.files.models import FileObject
from app.modules.files.repository import FileRepository
from app.modules.files.schemas import FileListOut, FileOut, FileShareOut
from app.modules.users import User

if TYPE_CHECKING:
    from app.models import Message

logger = structlog.get_logger(__name__)

#: 物理对象 key 前缀（与业务 ID 解耦，便于整体迁移到 S3/MinIO）
_OBJECT_PREFIX = "objects"
#: 服务端回填下载头时使用的兜底 MIME
_FALLBACK_CONTENT_TYPE = "application/octet-stream"
#: 分享令牌长度（secrets.token_urlsafe 的字节数 → 43 字符）
_SHARE_TOKEN_BYTES = 32
#: 合法的 Content-Type 字符集（防止下载头注入）
_CONTENT_TYPE_PATTERN = re.compile(r"^[A-Za-z0-9!#$&^_.+/-]{1,128}$")
#: 图片扩展名 → MIME 映射（与前端扩展名白名单保持一致）
_IMAGE_MIME_BY_EXT = {
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "gif": "image/gif",
    "webp": "image/webp",
}


@dataclass(frozen=True, slots=True)
class UploadOutcome:
    """上传结果：`cached=True` 表示密文已在服务端缓存中，本次没有重复落盘。"""

    file: FileOut
    share_token: str
    cached: bool


def storage_key_for(sha256_hex: str) -> str:
    """内容寻址 key：`objects/ab/cd/<sha256>`（两层分片，避免单目录文件过多）。"""
    return f"{_OBJECT_PREFIX}/{sha256_hex[:2]}/{sha256_hex[2:4]}/{sha256_hex}"


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _new_share_token() -> tuple[str, str]:
    token = secrets.token_urlsafe(_SHARE_TOKEN_BYTES)
    return token, _hash_token(token)


def _normalize_filename(raw: str) -> str:
    """只保留文件名本身：去掉路径、控制字符并限制长度。"""
    name = raw.replace("\\", "/").rsplit("/", 1)[-1].strip()
    name = "".join(ch for ch in name if ch.isprintable())
    if not name:
        raise ValidationError("文件名不能为空")
    return name[:255]


def _normalize_content_type(raw: str | None) -> str:
    if raw is None:
        return _FALLBACK_CONTENT_TYPE
    value = raw.strip()
    if not value or _CONTENT_TYPE_PATTERN.match(value) is None:
        return _FALLBACK_CONTENT_TYPE
    return value


def _file_extension(filename: str) -> str:
    return filename.rsplit(".", 1)[-1].lower() if "." in filename else ""


class FileService:
    def __init__(self, session: AsyncSession, settings: Settings, storage: StorageProvider) -> None:
        self._session = session
        self._settings = settings
        self._storage = storage
        self._repo = FileRepository(session)
        self._conversations = ConversationService(session)

    # ----------------------------------------------------------------- 上传
    async def upload(
        self,
        *,
        user: User,
        data: bytes,
        filename: str,
        content_type: str | None,
        declared_sha256: str,
        conversation_id: uuid.UUID | None = None,
        image_width: int | None = None,
        image_height: int | None = None,
        image_format: str | None = None,
    ) -> UploadOutcome:
        """校验大小/摘要/配额 → 命中缓存或落盘 → 记账 → 返回分享令牌。"""
        size = len(data)
        max_bytes = self._settings.files_max_bytes
        if size == 0:
            raise ValidationError("不能上传空文件")
        if size > max_bytes:
            raise PayloadTooLargeError(
                f"文件超过单次上限（{max_bytes} 字节）",
                detail={"max_bytes": max_bytes, "size": size},
            )

        actual_sha256 = hashlib.sha256(data).hexdigest()
        if not hmac.compare_digest(actual_sha256, declared_sha256.lower()):
            raise ValidationError("密文 sha256 与声明的值不一致")

        # 先锁上传者行再查重与算配额，避免并发上传同时通过配额检查（M3-FILES-5）
        await self._repo.lock_owner(user.id)

        name = _normalize_filename(filename)
        resolved_content_type = _normalize_content_type(content_type)
        image_meta = self._normalize_image_meta(
            filename=name,
            content_type=resolved_content_type,
            size=size,
            image_width=image_width,
            image_height=image_height,
            image_format=image_format,
        )

        # 独立文件去重：同一用户重复上传同名同密文时直接复用原缓存（不重复落盘与占配额）
        if conversation_id is None:
            existing = await self._repo.find_active_standalone(
                owner_id=user.id,
                filename=name,
                ciphertext_sha256=actual_sha256,
            )
            if existing is not None and await self._storage.exists(existing.storage_key):
                if self._settings.files_retention_days > 0:
                    existing.expires_at = datetime.now(UTC) + timedelta(
                        days=self._settings.files_retention_days
                    )
                    await self._repo.commit()
                logger.info(
                    "file_upload_reused",
                    file_id=str(existing.id),
                    owner_id=str(user.id),
                    size=size,
                )
                return UploadOutcome(
                    file=FileOut.model_validate(existing),
                    share_token="",
                    cached=True,
                )

        used = await self._repo.sum_active_bytes(user.id)
        quota = self._settings.files_user_quota_bytes
        if used + size > quota:
            raise AppError(
                ErrorCode.QUOTA_EXCEEDED,
                "文件存储配额不足",
                status_code=413,
                detail={"used_bytes": used, "quota_bytes": quota, "size": size},
            )

        # 全局磁盘水位：超过后拒绝新上传，避免把服务器磁盘写满（M3-FILES-5）
        watermark = self._settings.files_disk_high_watermark_bytes
        if watermark > 0:
            total = await self._repo.sum_all_bytes()
            if total + size > watermark:
                raise AppError(
                    ErrorCode.QUOTA_EXCEEDED,
                    "服务端存储空间不足，请稍后再试或联系管理员",
                    status_code=413,
                    detail={
                        "scope": "server",
                        "used_bytes": total,
                        "quota_bytes": watermark,
                        "size": size,
                    },
                )

        if conversation_id is not None:
            # 会话内文件：上传者必须是该会话的活跃成员（fail-closed）
            await self._conversations.require_member(
                user=user, conversation_id=conversation_id, action="conversation.read"
            )

        storage_key = storage_key_for(actual_sha256)
        cached = await self._storage.exists(storage_key)
        if not cached:
            # 物理对象始终以 octet-stream 保存：服务端不解释密文内容
            await self._storage.save(storage_key, data, content_type=_FALLBACK_CONTENT_TYPE)

        share_token, share_token_hash = _new_share_token()
        expires_at: datetime | None = None
        if self._settings.files_retention_days > 0:
            expires_at = datetime.now(UTC) + timedelta(days=self._settings.files_retention_days)

        record = await self._repo.create(
            owner_id=user.id,
            filename=name,
            content_type=resolved_content_type,
            size=size,
            ciphertext_sha256=actual_sha256,
            storage_key=storage_key,
            share_token_hash=share_token_hash,
            expires_at=expires_at,
            conversation_id=conversation_id,
            image_width=image_meta[0] if image_meta is not None else None,
            image_height=image_meta[1] if image_meta is not None else None,
            image_format=image_meta[2] if image_meta is not None else None,
        )
        await self._repo.commit()
        logger.info(
            "file_uploaded",
            file_id=str(record.id),
            owner_id=str(user.id),
            size=size,
            cached=cached,
        )
        return UploadOutcome(
            file=FileOut.model_validate(record),
            share_token=share_token,
            cached=cached,
        )

    def _normalize_image_meta(
        self,
        *,
        filename: str,
        content_type: str,
        size: int,
        image_width: int | None,
        image_height: int | None,
        image_format: str | None,
    ) -> tuple[int, int, str] | None:
        """校验客户端声明的图片元数据；非图片文件返回 None。"""
        if image_width is None and image_height is None and image_format is None:
            return None
        if self._settings.image_max_bytes > 0 and size > self._settings.image_max_bytes:
            raise AppError(
                ErrorCode.PAYLOAD_TOO_LARGE,
                f"图片体积超过上限（最大 {self._settings.image_max_bytes} 字节）",
                status_code=413,
                detail={"max_bytes": self._settings.image_max_bytes, "size": size},
            )
        allowed_formats = {
            item.strip().lower()
            for item in self._settings.image_allowed_formats.split(",")
            if item.strip()
        }
        if image_width is None or image_height is None or image_format is None:
            raise ValidationError("图片必须同时提供宽、高与格式")
        if image_format.lower() not in allowed_formats:
            raise ValidationError(f"不支持的图片格式（允许：{', '.join(sorted(allowed_formats))}）")
        if image_width <= 0 or image_height <= 0:
            raise ValidationError("图片宽高必须大于 0")
        if max(image_width, image_height) > self._settings.image_max_dimension:
            raise ValidationError(
                f"图片尺寸超过上限（最大 {self._settings.image_max_dimension} 像素）"
            )
        extension = _file_extension(filename)
        if extension not in allowed_formats and extension not in _IMAGE_MIME_BY_EXT:
            raise ValidationError("图片扩展名不在白名单内")
        expected_mime = _IMAGE_MIME_BY_EXT.get(extension)
        if expected_mime is not None and content_type != expected_mime:
            raise ValidationError("图片 Content-Type 与扩展名不一致")
        if image_format.lower() not in _IMAGE_MIME_BY_EXT:
            raise ValidationError("图片格式无法映射到已知 MIME")
        return image_width, image_height, image_format.lower()

    # ----------------------------------------------------------------- 关联消息
    async def link_message(
        self, *, user: User, file_id: uuid.UUID, message_id: uuid.UUID
    ) -> FileOut:
        """把文件关联到消息（仅上传者；消息必须属于同一会话）。"""
        record = await self._repo.get_active(file_id)
        if record is None:
            raise NotFoundError("文件不存在")
        if record.owner_id != user.id:
            raise ForbiddenError("只能关联自己上传的文件")
        if record.conversation_id is None:
            raise ValidationError("独立传输的文件不属于任何会话")
        if record.message_id is not None:
            raise ValidationError("文件已关联消息")
        await self._conversations.require_member(
            user=user, conversation_id=record.conversation_id, action="message.send"
        )
        message = await self._require_message(message_id)
        if message.conversation_id != record.conversation_id:
            raise ValidationError("消息与文件不属于同一会话")
        if message.sender_type != "user" or message.sender_id != user.id:
            raise ForbiddenError("只能将文件关联到自己发送的消息")
        await self._repo.set_message_id(record, message_id)
        await self._repo.commit()
        return FileOut.model_validate(record)

    async def clone_ciphertext_for_owner(
        self,
        *,
        owner_id: uuid.UUID,
        source: FileObject,
    ) -> FileObject:
        """为个人表情包复制一条「仅当前账号拥有」的密文引用，保住物理对象。

        复用源文件的 `storage_key`：物理密文仍只有一份，但新增一行 owner 记账，
        因此原上传者删除源文件时不会误删表情包依赖的密文。
        """
        _share_token, share_token_hash = _new_share_token()
        record = await self._repo.create(
            owner_id=owner_id,
            filename=source.filename,
            content_type=source.content_type,
            size=source.size,
            ciphertext_sha256=source.ciphertext_sha256,
            storage_key=source.storage_key,
            share_token_hash=share_token_hash,
            expires_at=None,
            conversation_id=None,
            image_width=source.image_width,
            image_height=source.image_height,
            image_format=source.image_format,
        )
        await self._repo.flush()
        return record

    # ----------------------------------------------------------------- 读取
    async def download(
        self, *, file_id: uuid.UUID, user: User | None, share: str | None
    ) -> tuple[bytes, FileObject]:
        record = await self._require_access(file_id=file_id, user=user, share=share)
        if not await self._storage.exists(record.storage_key):
            # 物理对象可能被运维清理（缓存语义），与"文件不存在"同样处理
            raise NotFoundError("文件密文已不在缓存中")
        data = await self._storage.read(record.storage_key)
        return data, record

    async def get_meta(
        self, *, file_id: uuid.UUID, user: User | None, share: str | None
    ) -> FileOut:
        record = await self._require_access(file_id=file_id, user=user, share=share)
        return FileOut.model_validate(record)

    async def list_files(self, *, user: User) -> FileListOut:
        records = await self._repo.list_by_owner(user.id)
        total_bytes = await self._repo.sum_active_bytes(user.id)
        return FileListOut(
            items=[FileOut.model_validate(record) for record in records],
            total_bytes=total_bytes,
            quota_bytes=self._settings.files_user_quota_bytes,
        )

    # ----------------------------------------------------------------- 维护
    async def delete(self, *, user: User, file_id: uuid.UUID) -> None:
        """软删除文件行；先提交事务再复核引用数为 0 才回收物理对象，防止删传竞态与回滚丢文件。"""
        record = await self._repo.get_active(file_id)
        if record is None:
            raise NotFoundError("文件不存在")
        if record.owner_id != user.id:
            raise ForbiddenError("只能删除自己上传的文件")

        storage_key = record.storage_key
        record.deleted_at = datetime.now(UTC)
        await self._repo.commit()
        remaining = await self._repo.count_active_by_storage_key(storage_key)
        if remaining == 0:
            await self._storage.delete(storage_key)
        logger.info("file_deleted", file_id=str(file_id), owner_id=str(user.id))

    async def cleanup_expired(self, *, limit: int = 200) -> int:
        """回收过期文件：先提交软删记录，再复核引用计数归零后删除物理密文（M3-FILES-5）。

        由后台周期任务调用；返回本轮清理条数。
        """
        now = datetime.now(UTC)
        expired = await self._repo.list_expired(before=now, limit=limit)
        if not expired:
            return 0
        candidate_keys: set[str] = set()
        for record in expired:
            record.deleted_at = now
            candidate_keys.add(record.storage_key)
        await self._repo.commit()
        for storage_key in candidate_keys:
            remaining = await self._repo.count_active_by_storage_key(storage_key)
            if remaining == 0:
                await self._storage.delete(storage_key)
        cleaned = len(expired)
        logger.info("files_cleanup", cleaned=cleaned)
        return cleaned

    async def rotate_share(self, *, user: User, file_id: uuid.UUID) -> FileShareOut:
        """轮换分享令牌：旧地址立即失效（用于地址泄漏后止损）。"""
        record = await self._repo.get_active(file_id)
        if record is None:
            raise NotFoundError("文件不存在")
        if record.owner_id != user.id:
            raise ForbiddenError("只能分享自己上传的文件")

        token, token_hash = _new_share_token()
        record.share_token_hash = token_hash
        await self._repo.commit()
        return FileShareOut(file_id=record.id, share_token=token)

    # ----------------------------------------------------------------- 内部
    async def _require_message(self, message_id: uuid.UUID) -> Message:
        """取消息（延迟导入模型聚合入口，避免模块间服务循环依赖）。"""
        from app.models import Message as MessageModel

        message = await self._session.get(MessageModel, message_id)
        if message is None or message.deleted_at is not None:
            raise NotFoundError("消息不存在")
        return message

    async def _require_access(
        self, *, file_id: uuid.UUID, user: User | None, share: str | None
    ) -> FileObject:
        record = await self._repo.get_active(file_id)
        if record is None:
            raise NotFoundError("文件不存在")
        if record.expires_at is not None and record.expires_at <= datetime.now(UTC):
            raise NotFoundError("文件已过期")

        # 会话内文件：下载权限跟随会话成员（含上传者本人，退出后也失去权限）
        if record.conversation_id is not None:
            if user is None:
                raise ForbiddenError("会话内文件需要登录且是会话成员才能下载")
            try:
                await self._conversations.require_member(
                    user=user,
                    conversation_id=record.conversation_id,
                    action="conversation.read",
                )
            except AppError as error:
                raise ForbiddenError("你不是该文件所属会话的成员，无法下载") from error
            return record

        if user is not None and record.owner_id == user.id:
            return record
        if share and hmac.compare_digest(_hash_token(share), record.share_token_hash):
            return record
        # 不区分「不存在」与「无权限」，避免被用来枚举文件 ID
        raise NotFoundError("文件不存在或分享地址无效")


__all__ = ["FileService", "UploadOutcome", "storage_key_for"]
