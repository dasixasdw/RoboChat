"""个人表情包数据访问（只做 SQL）。"""

from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.stickers.models import Sticker


class StickerRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def find_active_by_source(
        self, account_id: uuid.UUID, source_file_id: uuid.UUID
    ) -> Sticker | None:
        statement = select(Sticker).where(
            Sticker.account_id == account_id,
            Sticker.source_file_id == source_file_id,
            Sticker.status == "active",
        )
        return (await self._session.execute(statement)).scalar_one_or_none()

    async def find_any_by_source(
        self, account_id: uuid.UUID, source_file_id: uuid.UUID
    ) -> Sticker | None:
        """按 (account_id, source_file_id) 查询任意状态行（软删重存复用）。"""
        statement = select(Sticker).where(
            Sticker.account_id == account_id,
            Sticker.source_file_id == source_file_id,
        )
        return (await self._session.execute(statement)).scalar_one_or_none()

    async def count_active(self, account_id: uuid.UUID) -> int:
        statement = select(func.count()).where(
            Sticker.account_id == account_id,
            Sticker.status == "active",
        )
        return int((await self._session.execute(statement)).scalar_one())

    async def create(self, *, account_id: uuid.UUID, **values: object) -> Sticker:
        record = Sticker(account_id=account_id, **values)
        self._session.add(record)
        await self._session.flush()
        return record

    async def list_active(self, account_id: uuid.UUID) -> list[Sticker]:
        statement = (
            select(Sticker)
            .where(Sticker.account_id == account_id, Sticker.status == "active")
            .order_by(Sticker.created_at.desc())
        )
        return list((await self._session.execute(statement)).scalars().all())

    async def get_for_account(self, account_id: uuid.UUID, sticker_id: uuid.UUID) -> Sticker | None:
        statement = select(Sticker).where(
            Sticker.id == sticker_id,
            Sticker.account_id == account_id,
            Sticker.status == "active",
        )
        return (await self._session.execute(statement)).scalar_one_or_none()

    async def flush(self) -> None:
        await self._session.flush()

    async def commit(self) -> None:
        await self._session.commit()
