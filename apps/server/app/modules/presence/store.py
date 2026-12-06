"""在线状态存储（M2-PRES-1）。

设计要点
--------
- Redis 优先：`presence:online:<uid>` 存 ISO 时间戳并带 TTL，多实例共享；
  心跳续期 = SET 覆盖 + 重置 TTL；`presence:seen:<uid>` 保留最近一次在线时间（长 TTL）。
- 无 Redis 降级：进程内字典 + 单调时钟过期，单实例可用。
- `touch()` 返回「本次是否由离线变为在线」，用于避免心跳刷屏事件。
- 内存实现有 MAX_ENTRIES 上限，防止伪造大量 user_id 撑爆进程。
"""

from __future__ import annotations

import time
import uuid
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Protocol

from redis.asyncio import Redis

from app.core.config import Settings
from app.core.redis import get_redis

ONLINE_KEY = "presence:online:{user_id}"
SEEN_KEY = "presence:seen:{user_id}"


@dataclass(frozen=True, slots=True)
class PresenceRecord:
    user_id: uuid.UUID
    online: bool
    last_seen_at: datetime | None = None


class PresenceStore(Protocol):
    async def touch(self, user_id: uuid.UUID, *, ttl_seconds: int) -> bool:
        """标记在线并续期；返回 True 表示本次由离线变为在线。"""
        ...

    async def mark_offline(self, user_id: uuid.UUID) -> None: ...

    async def get(self, user_id: uuid.UUID) -> PresenceRecord: ...

    async def get_many(self, user_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, PresenceRecord]: ...

    async def online_user_ids(self) -> list[uuid.UUID]: ...


class MemoryPresenceStore:
    """进程内实现（无 Redis 时的降级）。"""

    MAX_ENTRIES = 10_000

    def __init__(self, now: Callable[[], float] = time.monotonic) -> None:
        self._now = now
        self._online: dict[uuid.UUID, tuple[float, datetime]] = {}
        self._last_seen: dict[uuid.UUID, datetime] = {}

    def _visible(self, user_id: uuid.UUID) -> tuple[float, datetime] | None:
        entry = self._online.get(user_id)
        if entry is None:
            return None
        deadline, _seen_at = entry
        if deadline <= self._now():
            self._online.pop(user_id, None)
            return None
        return entry

    async def touch(self, user_id: uuid.UUID, *, ttl_seconds: int) -> bool:
        now_ts = self._now()
        was_online = self._visible(user_id) is not None
        seen_at = datetime.now(UTC)
        self._last_seen[user_id] = seen_at
        self._online[user_id] = (now_ts + ttl_seconds, seen_at)
        if len(self._online) > self.MAX_ENTRIES:
            oldest = min(self._online, key=lambda key: self._online[key][0])
            self._online.pop(oldest, None)
        return not was_online

    async def mark_offline(self, user_id: uuid.UUID) -> None:
        entry = self._online.pop(user_id, None)
        if entry is not None:
            self._last_seen[user_id] = entry[1]

    async def get(self, user_id: uuid.UUID) -> PresenceRecord:
        entry = self._visible(user_id)
        if entry is not None:
            return PresenceRecord(user_id=user_id, online=True, last_seen_at=entry[1])
        return PresenceRecord(
            user_id=user_id, online=False, last_seen_at=self._last_seen.get(user_id)
        )

    async def get_many(self, user_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, PresenceRecord]:
        return {user_id: await self.get(user_id) for user_id in user_ids}

    async def online_user_ids(self) -> list[uuid.UUID]:
        return [user_id for user_id in list(self._online) if self._visible(user_id) is not None]

    def clear(self) -> None:
        self._online.clear()
        self._last_seen.clear()


class RedisPresenceStore:
    """Redis 实现（多实例共享，TTL 自动过期）。"""

    def __init__(self, client: Redis, *, seen_ttl_seconds: int) -> None:
        self._client = client
        self._seen_ttl = seen_ttl_seconds

    async def touch(self, user_id: uuid.UUID, *, ttl_seconds: int) -> bool:
        key = ONLINE_KEY.format(user_id=user_id)
        value = datetime.now(UTC).isoformat()
        created = await self._client.set(key, value, ex=ttl_seconds, nx=True)
        if not created:
            await self._client.set(key, value, ex=ttl_seconds)
        await self._client.set(SEEN_KEY.format(user_id=user_id), value, ex=self._seen_ttl)
        return bool(created)

    async def mark_offline(self, user_id: uuid.UUID) -> None:
        key = ONLINE_KEY.format(user_id=user_id)
        value = await self._client.get(key)
        if value is not None:
            await self._client.set(SEEN_KEY.format(user_id=user_id), value, ex=self._seen_ttl)
        await self._client.delete(key)

    async def get(self, user_id: uuid.UUID) -> PresenceRecord:
        value = await self._client.get(ONLINE_KEY.format(user_id=user_id))
        if value is not None:
            return PresenceRecord(user_id=user_id, online=True, last_seen_at=_parse(value))
        seen = await self._client.get(SEEN_KEY.format(user_id=user_id))
        return PresenceRecord(user_id=user_id, online=False, last_seen_at=_parse(seen))

    async def get_many(self, user_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, PresenceRecord]:
        if not user_ids:
            return {}
        keys = [ONLINE_KEY.format(user_id=user_id) for user_id in user_ids]
        values = await self._client.mget(keys)
        result: dict[uuid.UUID, PresenceRecord] = {}
        for user_id, value in zip(user_ids, values, strict=True):
            result[user_id] = PresenceRecord(
                user_id=user_id, online=value is not None, last_seen_at=_parse(value)
            )
        return result

    async def online_user_ids(self) -> list[uuid.UUID]:
        ids: list[uuid.UUID] = []
        async for key in self._client.scan_iter(match="presence:online:*"):
            raw = key.decode() if isinstance(key, bytes) else str(key)
            suffix = raw.rsplit(":", 1)[-1]
            try:
                ids.append(uuid.UUID(suffix))
            except ValueError:
                continue
        return ids


def _parse(value: str | bytes | None) -> datetime | None:
    if not value:
        return None
    if isinstance(value, bytes):
        value = value.decode("utf-8", errors="replace")
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        return None


def build_presence_store(settings: Settings) -> PresenceStore:
    """按当前连接情况选择实现：有 Redis 用 Redis，否则进程内。"""
    if not settings.presence_enabled:
        return MemoryPresenceStore()
    client = get_redis()
    if client is not None:
        return RedisPresenceStore(client, seen_ttl_seconds=settings.presence_last_seen_ttl_seconds)
    return MemoryPresenceStore()


__all__ = [
    "MemoryPresenceStore",
    "PresenceRecord",
    "PresenceStore",
    "RedisPresenceStore",
    "build_presence_store",
]
