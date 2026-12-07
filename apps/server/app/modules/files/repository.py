"""文件域数据访问（只做查询/写入，不做权限与业务判断）。"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.files.models import FileObject
from app.modules.users import User


class FileRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(
        self,
        *,
        owner_id: uuid.UUID,
        filename: str,
        content_type: str,
        size: int,
        ciphertext_sha256: str,
        storage_key: str,
        share_token_hash: str,
        expires_at: datetime | None,
        conversation_id: uuid.UUID | None = None,
        image_width: int | None = None,
        image_height: int | None = None,
        image_format: str | None = None,
    ) -> FileObject:
        record = FileObject(
            owner_id=owner_id,
            filename=filename,
            content_type=content_type,
            size=size,
            ciphertext_sha256=ciphertext_sha256,
            storage_key=storage_key,
            share_token_hash=share_token_hash,
            expires_at=expires_at,
            conversation_id=conversation_id,
            image_width=image_width,
            image_height=image_height,
            image_format=image_format,
        )
        self._session.add(record)
        await self._session.flush()
        return record

    async def get_active(self, file_id: uuid.UUID) -> FileObject | None:
        """按 ID 取未删除的文件行。"""
        statement = select(FileObject).where(
            FileObject.id == file_id,
            FileObject.deleted_at.is_(None),
        )
        return (await self._session.execute(statement)).scalar_one_or_none()

    async def find_active_standalone(
        self,
        *,
        owner_id: uuid.UUID,
        filename: str,
        ciphertext_sha256: str,
    ) -> FileObject | None:
        """查找同一用户已上传的同名同密文独立文件（去重复用，不重复占配额与列表）。"""
        statement = (
            select(FileObject)
            .where(
                FileObject.owner_id == owner_id,
                FileObject.conversation_id.is_(None),
                FileObject.filename == filename,
                FileObject.ciphertext_sha256 == ciphertext_sha256,
                FileObject.deleted_at.is_(None),
            )
            .order_by(FileObject.created_at.desc())
            .limit(1)
        )
        return (await self._session.execute(statement)).scalar_one_or_none()

    async def list_by_owner(self, owner_id: uuid.UUID, *, limit: int = 200) -> list[FileObject]:
        statement = (
            select(FileObject)
            .where(FileObject.owner_id == owner_id, FileObject.deleted_at.is_(None))
            .order_by(FileObject.created_at.desc())
            .limit(limit)
        )
        return list((await self._session.execute(statement)).scalars().all())

    async def lock_owner(self, owner_id: uuid.UUID) -> None:
        """串行化同一上传者的配额检查（M3-FILES-5）。"""
        await self._session.execute(select(User.id).where(User.id == owner_id).with_for_update())

    async def sum_active_bytes(self, owner_id: uuid.UUID) -> int:
        """当前用户占用的密文总字节数（配额计算）。"""
        statement = select(func.coalesce(func.sum(FileObject.size), 0)).where(
            FileObject.owner_id == owner_id,
            FileObject.deleted_at.is_(None),
        )
        return int((await self._session.execute(statement)).scalar_one())

    async def sum_all_bytes(self) -> int:
        """全站有效密文总字节数（全局磁盘水位，M3-FILES-5）。"""
        statement = select(func.coalesce(func.sum(FileObject.size), 0)).where(
            FileObject.deleted_at.is_(None)
        )
        return int((await self._session.execute(statement)).scalar_one())

    async def count_active_by_storage_key(self, storage_key: str) -> int:
        """同一密文对象的有效引用数（用于回收物理对象）。"""
        statement = select(func.count()).where(
            FileObject.storage_key == storage_key,
            FileObject.deleted_at.is_(None),
        )
        return int((await self._session.execute(statement)).scalar_one())

    async def list_expired(self, *, before: datetime, limit: int = 200) -> list[FileObject]:
        """到期且未删除的文件（后台清理用，M3-FILES-5）。"""
        statement = (
            select(FileObject)
            .where(
                FileObject.deleted_at.is_(None),
                FileObject.expires_at.is_not(None),
                FileObject.expires_at <= before,
            )
            .order_by(FileObject.expires_at)
            .limit(limit)
        )
        return list((await self._session.execute(statement)).scalars().all())

    async def set_message_id(self, record: FileObject, message_id: uuid.UUID) -> None:
        """回填文件关联的消息 ID。"""
        record.message_id = message_id
        await self._session.flush()

    async def flush(self) -> None:
        await self._session.flush()

    async def commit(self) -> None:
        await self._session.commit()
