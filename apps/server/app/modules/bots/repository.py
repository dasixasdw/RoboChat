"""Bot 域数据访问层（只做 SQL / 状态读写，不含业务判断与密钥操作）。

AI 运行记录（`ai_runs`）的读写由 `app.modules.ai.repository.AIRunRepository` 负责。
"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.bots.models import Bot, BotKey


class BotRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create_bot(self, *, owner_id: uuid.UUID, name: str) -> Bot:
        bot = Bot(owner_id=owner_id, name=name)
        self._session.add(bot)
        await self._session.flush()
        return bot

    async def get_active_bot(self, bot_id: uuid.UUID) -> Bot | None:
        bot = await self._session.get(Bot, bot_id)
        if bot is None or bot.deleted_at is not None:
            return None
        return bot

    async def get_bot(self, bot_id: uuid.UUID) -> Bot | None:
        return await self._session.get(Bot, bot_id)

    async def lock_bot(self, bot_id: uuid.UUID) -> Bot | None:
        """加行锁串行化 Bot 密钥轮换等并发写操作（PostgreSQL FOR UPDATE）。"""
        statement = (
            select(Bot)
            .where(Bot.id == bot_id, Bot.deleted_at.is_(None))
            .with_for_update()
        )
        return (await self._session.execute(statement)).scalar_one_or_none()

    async def list_by_ids(self, bot_ids: list[uuid.UUID]) -> list[Bot]:
        if not bot_ids:
            return []
        statement = select(Bot).where(Bot.id.in_(bot_ids), Bot.deleted_at.is_(None))
        return list((await self._session.execute(statement)).scalars())

    async def list_all_bots(self) -> list[Bot]:
        statement = select(Bot).where(Bot.deleted_at.is_(None)).order_by(Bot.created_at.desc())
        return list((await self._session.execute(statement)).scalars())

    async def list_bots(self, owner_id: uuid.UUID) -> list[Bot]:
        statement = (
            select(Bot)
            .where(Bot.owner_id == owner_id, Bot.deleted_at.is_(None))
            .order_by(Bot.created_at.desc())
        )
        return list((await self._session.execute(statement)).scalars())

    async def create_key_version(
        self,
        *,
        bot_id: uuid.UUID,
        version: int,
        public_key_bundle: str,
        encrypted_seed_768: str,
        encrypted_seed_1024: str,
    ) -> BotKey:
        key = BotKey(
            bot_id=bot_id,
            version=version,
            public_key_bundle=public_key_bundle,
            encrypted_seed_768=encrypted_seed_768,
            encrypted_seed_1024=encrypted_seed_1024,
            is_active=True,
        )
        self._session.add(key)
        await self._session.flush()
        return key

    async def latest_version(self, bot_id: uuid.UUID) -> int:
        statement = select(BotKey.version).where(BotKey.bot_id == bot_id)
        versions = list((await self._session.execute(statement)).scalars())
        return max(versions) if versions else 0

    async def get_active_key(self, bot_id: uuid.UUID) -> BotKey | None:
        statement = select(BotKey).where(BotKey.bot_id == bot_id, BotKey.is_active.is_(True))
        return (await self._session.execute(statement)).scalar_one_or_none()

    async def list_key_versions(self, bot_id: uuid.UUID) -> list[BotKey]:
        """按版本倒序返回（最新在前），供解密时逐个尝试历史密钥。"""
        statement = select(BotKey).where(BotKey.bot_id == bot_id).order_by(BotKey.version.desc())
        return list((await self._session.execute(statement)).scalars())

    async def deactivate_keys(self, bot_id: uuid.UUID) -> None:
        for key in await self.list_key_versions(bot_id):
            key.is_active = False
        await self._session.flush()


__all__ = ["BotRepository"]
