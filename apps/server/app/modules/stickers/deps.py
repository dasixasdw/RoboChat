"""个人表情包依赖装配。"""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.db import get_session
from app.core.storage import StorageProvider
from app.modules.files import get_file_storage
from app.modules.stickers.service import StickerService

SessionDep = Annotated[AsyncSession, Depends(get_session)]
SettingsDep = Annotated[Settings, Depends(get_settings)]


def get_sticker_service(
    session: SessionDep,
    settings: SettingsDep,
    storage: Annotated[StorageProvider, Depends(get_file_storage)],
) -> StickerService:
    return StickerService(session, settings, storage)


StickerServiceDep = Annotated[StickerService, Depends(get_sticker_service)]
