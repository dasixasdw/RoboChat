"""个人表情包业务逻辑：保存（幂等）、列表、删除（仅删账号绑定）。"""

from __future__ import annotations

import uuid

import structlog
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import ForbiddenError, NotFoundError, ValidationError
from app.core.storage import StorageProvider
from app.modules.conversations import ConversationService
from app.modules.files import FileObject, FileService
from app.modules.stickers.repository import StickerRepository
from app.modules.stickers.schemas import StickerListOut, StickerOut
from app.modules.users import User

logger = structlog.get_logger(__name__)


class StickerService:
    def __init__(self, session: AsyncSession, settings: Settings, storage: StorageProvider) -> None:
        self._session = session
        self._settings = settings
        self._files = FileService(session, settings, storage)
        self._repo = StickerRepository(session)
        self._conversations = ConversationService(session)

    async def create(
        self,
        *,
        user: User,
        source_file_id: uuid.UUID,
        source_message_id: uuid.UUID | None,
    ) -> StickerOut:
        source = await self._require_source_file(user=user, file_id=source_file_id)
        if source.image_format is None or source.image_width is None or source.image_height is None:
            raise ValidationError("只能把图片消息保存为表情包")

        existing = await self._repo.find_active_by_source(user.id, source.id)
        if existing is not None:
            return StickerOut.model_validate(existing)

        count = await self._repo.count_active(user.id)
        if count >= self._settings.sticker_max_per_account:
            raise ValidationError(
                f"表情包数量已达上限（{self._settings.sticker_max_per_account}），请先删除一些"
            )

        owned = await self._files.clone_ciphertext_for_owner(owner_id=user.id, source=source)
        try:
            sticker = await self._repo.create(
                account_id=user.id,
                source_file_id=source.id,
                file_id=owned.id,
                source_message_id=source_message_id,
                width=source.image_width,
                height=source.image_height,
                format=source.image_format,
                size=source.size,
            )
            await self._repo.commit()
        except IntegrityError:
            # 并发重复保存：回滚到已存在的记录，幂等返回
            await self._session.rollback()
            existing = await self._repo.find_active_by_source(user.id, source.id)
            if existing is None:  # pragma: no cover - 理论上不会发生
                raise
            return StickerOut.model_validate(existing)

        logger.info(
            "sticker_saved",
            sticker_id=str(sticker.id),
            account_id=str(user.id),
            source_file_id=str(source.id),
        )
        return StickerOut.model_validate(sticker)

    async def list(self, *, user: User) -> StickerListOut:
        records = await self._repo.list_active(user.id)
        return StickerListOut(
            items=[StickerOut.model_validate(record) for record in records],
            total=len(records),
            limit=self._settings.sticker_max_per_account,
        )

    async def delete(self, *, user: User, sticker_id: uuid.UUID) -> None:
        sticker = await self._repo.get_for_account(user.id, sticker_id)
        if sticker is None:
            raise NotFoundError("表情包不存在或不属于当前账号")
        sticker.status = "deleted"
        await self._repo.commit()
        logger.info("sticker_deleted", sticker_id=str(sticker_id), account_id=str(user.id))

    async def _require_source_file(self, *, user: User, file_id: uuid.UUID) -> FileObject:
        source = await self._session.get(FileObject, file_id)
        if source is None or source.deleted_at is not None:
            raise NotFoundError("源图片不存在")
        if source.conversation_id is not None:
            try:
                await self._conversations.require_member(
                    user=user, conversation_id=source.conversation_id, action="conversation.read"
                )
            except Exception as exc:
                raise ForbiddenError("你不是该图片所属会话的成员，无法保存") from exc
            return source
        if source.owner_id != user.id:
            raise ForbiddenError("只能保存自己上传或所在会话内的图片")
        return source
