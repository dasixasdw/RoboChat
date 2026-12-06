"""在线状态服务（M2-PRES-1/2/3）。

- `set_online` / `set_offline`：连接建立/断开时调用，状态**变化**才广播；
- `touch`：心跳续期，不广播（避免每个心跳都推事件）；
- 广播范围：与该用户有共同会话的活跃成员（见 `ConversationService.peer_user_ids`）。
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence

import structlog
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import Settings
from app.core.events import DomainEvent, get_event_bus
from app.modules.conversations import ConversationService
from app.modules.presence.events import EVENT_PRESENCE_UPDATE, PresenceUpdatePayload
from app.modules.presence.store import PresenceRecord, PresenceStore

logger = structlog.get_logger(__name__)


class PresenceService:
    def __init__(
        self,
        settings: Settings,
        session_factory: async_sessionmaker[AsyncSession],
        store: PresenceStore,
    ) -> None:
        self._settings = settings
        self._session_factory = session_factory
        self._store = store

    # ----------------------------------------------------------------- 状态变更
    async def touch(self, user_id: uuid.UUID) -> None:
        """心跳续期（不广播）；TTL 已过期、由本帧重新拉回在线时补发一次上线事件。"""
        became_online = await self._store.touch(
            user_id, ttl_seconds=self._settings.presence_ttl_seconds
        )
        if became_online:
            await self._publish(await self._store.get(user_id))

    async def set_online(self, user_id: uuid.UUID) -> PresenceRecord:
        became_online = await self._store.touch(
            user_id, ttl_seconds=self._settings.presence_ttl_seconds
        )
        record = await self._store.get(user_id)
        if became_online:
            await self._publish(record)
        return record

    async def set_offline(self, user_id: uuid.UUID) -> PresenceRecord:
        was_online = (await self._store.get(user_id)).online
        await self._store.mark_offline(user_id)
        record = await self._store.get(user_id)
        if was_online:
            await self._publish(record)
        return record

    # ----------------------------------------------------------------- 查询
    async def get(self, user_id: uuid.UUID) -> PresenceRecord:
        return await self._store.get(user_id)

    async def get_many(self, user_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, PresenceRecord]:
        return await self._store.get_many(user_ids)

    async def online_user_ids(self) -> list[uuid.UUID]:
        """管理员：当前所有在线用户（Redis SCAN / 内存实现）。"""
        return await self._store.online_user_ids()

    # ----------------------------------------------------------------- 内部
    async def _publish(self, record: PresenceRecord) -> None:
        try:
            async with self._session_factory() as session:
                recipients = await ConversationService(session).peer_user_ids(record.user_id)
        except Exception:
            logger.exception("presence_peer_lookup_failed", user_id=str(record.user_id))
            recipients = []
        recipients = [user_id for user_id in recipients if user_id != record.user_id]
        if not recipients:
            return
        await get_event_bus().publish(
            DomainEvent(
                event_type=EVENT_PRESENCE_UPDATE,
                payload=PresenceUpdatePayload(
                    user_id=record.user_id,
                    online=record.online,
                    last_seen_at=record.last_seen_at,
                    recipient_ids=recipients,
                ),
            )
        )


__all__ = ["PresenceService"]
