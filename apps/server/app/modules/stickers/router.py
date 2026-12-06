"""个人表情包 HTTP 接口。"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Path, Response, status

from app.api.deps import CurrentUserDep
from app.modules.stickers.deps import StickerServiceDep
from app.modules.stickers.schemas import StickerCreateRequest, StickerListOut, StickerOut

router = APIRouter(prefix="/stickers", tags=["stickers"])

StickerId = Annotated[uuid.UUID, Path(description="表情包 ID")]


@router.post(
    "",
    response_model=StickerOut,
    status_code=status.HTTP_201_CREATED,
    summary="保存图片为个人表情包（幂等）",
)
async def create_sticker(
    payload: StickerCreateRequest,
    user: CurrentUserDep,
    service: StickerServiceDep,
) -> StickerOut:
    return await service.create(
        user=user,
        source_file_id=payload.source_file_id,
        source_message_id=payload.source_message_id,
    )


@router.get("", response_model=StickerListOut, summary="我的表情包列表")
async def list_stickers(user: CurrentUserDep, service: StickerServiceDep) -> StickerListOut:
    return await service.list(user=user)


@router.delete(
    "/{sticker_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    summary="删除个人表情包（仅删除账号绑定，不影响原图/原消息）",
)
async def delete_sticker(
    sticker_id: StickerId,
    user: CurrentUserDep,
    service: StickerServiceDep,
) -> Response:
    await service.delete(user=user, sticker_id=sticker_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
