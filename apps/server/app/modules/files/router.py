"""文件传输 HTTP 接口（M3-FILES）。

- `POST   /files`                  上传密文（原始 octet-stream body + 元数据 query）
- `GET    /files`                  我的文件列表与配额
- `GET    /files/{file_id}`        下载密文（所有者，或持有分享令牌）
- `GET    /files/{file_id}/meta`   读取元数据（同下载鉴权）
- `DELETE /files/{file_id}`        删除并回收密文缓存
- `POST   /files/{file_id}/share`  轮换分享令牌（旧地址立即失效）

隐私边界：请求/响应体里的文件字节始终是客户端加密后的密文，服务端不解释内容。
"""

from __future__ import annotations

import urllib.parse
import uuid
from typing import Annotated

from fastapi import APIRouter, Body, Path, Query, Response, status

from app.api.deps import CurrentUserDep, OptionalUserDep
from app.modules.files.deps import FileServiceDep
from app.modules.files.schemas import (
    FileLinkRequest,
    FileListOut,
    FileOut,
    FileShareOut,
    FileUploadOut,
)

router = APIRouter(prefix="/files", tags=["files"])

FileId = Annotated[uuid.UUID, Path(description="文件 ID")]


def _content_disposition(filename: str) -> str:
    """RFC 6266/5987：中文文件名走 `filename*`，ASCII 兜底防头注入。"""
    ascii_name = filename.encode("ascii", "ignore").decode("ascii").replace('"', "_") or "file"
    encoded = urllib.parse.quote(filename, safe="")
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{encoded}"


@router.post(
    "",
    response_model=FileUploadOut,
    status_code=status.HTTP_201_CREATED,
    summary="上传文件密文（服务端按 sha256 内容寻址缓存）",
)
async def upload_file(
    data: Annotated[bytes, Body(media_type="application/octet-stream", description="密文字节")],
    user: CurrentUserDep,
    service: FileServiceDep,
    filename: Annotated[
        str, Query(min_length=1, max_length=512, description="原始文件名（元数据）")
    ],
    sha256: Annotated[str, Query(pattern=r"^[0-9a-fA-F]{64}$", description="密文 sha256（hex）")],
    content_type: Annotated[
        str | None, Query(max_length=128, description="原始 MIME（元数据，可空）")
    ] = None,
    conversation_id: Annotated[
        uuid.UUID | None,
        Query(description="所属会话（会话内文件必填；独立传输不传）"),
    ] = None,
    image_width: Annotated[int | None, Query(gt=0, description="图片宽度（像素）")] = None,
    image_height: Annotated[int | None, Query(gt=0, description="图片高度（像素）")] = None,
    image_format: Annotated[
        str | None, Query(min_length=1, max_length=16, description="图片格式（小写扩展名）")
    ] = None,
) -> FileUploadOut:
    outcome = await service.upload(
        user=user,
        data=data,
        filename=filename,
        content_type=content_type,
        declared_sha256=sha256,
        conversation_id=conversation_id,
        image_width=image_width,
        image_height=image_height,
        image_format=image_format,
    )
    return FileUploadOut(
        file=outcome.file,
        share_token=outcome.share_token,
        cached=outcome.cached,
    )


@router.get("", response_model=FileListOut, summary="我的文件列表（含配额用量）")
async def list_files(user: CurrentUserDep, service: FileServiceDep) -> FileListOut:
    return await service.list_files(user=user)


@router.get(
    "/{file_id}",
    response_model=None,
    response_class=Response,
    responses={
        200: {
            "content": {"application/octet-stream": {}},
            "description": "文件密文（客户端自行解密）",
        }
    },
    summary="下载文件密文（所有者或分享令牌）",
)
async def download_file(
    file_id: FileId,
    user: OptionalUserDep,
    service: FileServiceDep,
    share: Annotated[str | None, Query(max_length=128, description="分享令牌")] = None,
) -> Response:
    data, record = await service.download(file_id=file_id, user=user, share=share)
    return Response(
        content=data,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": _content_disposition(record.filename),
            "Content-Length": str(record.size),
            "X-Content-Type-Options": "nosniff",
            "X-Robochat-File-Sha256": record.ciphertext_sha256,
            "X-Robochat-File-Name": urllib.parse.quote(record.filename, safe=""),
            "Cache-Control": "private, no-store",
        },
    )


@router.get("/{file_id}/meta", response_model=FileOut, summary="文件元数据（同下载鉴权）")
async def get_file_meta(
    file_id: FileId,
    user: OptionalUserDep,
    service: FileServiceDep,
    share: Annotated[str | None, Query(max_length=128, description="分享令牌")] = None,
) -> FileOut:
    return await service.get_meta(file_id=file_id, user=user, share=share)


@router.delete(
    "/{file_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    summary="删除文件（引用计数归零时回收物理密文）",
)
async def delete_file(
    file_id: FileId,
    user: CurrentUserDep,
    service: FileServiceDep,
) -> Response:
    await service.delete(user=user, file_id=file_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{file_id}/link",
    response_model=FileOut,
    summary="把文件关联到消息（发送成功后回填 message_id）",
)
async def link_file(
    file_id: FileId,
    payload: FileLinkRequest,
    user: CurrentUserDep,
    service: FileServiceDep,
) -> FileOut:
    return await service.link_message(user=user, file_id=file_id, message_id=payload.message_id)


@router.post(
    "/{file_id}/share",
    response_model=FileShareOut,
    summary="轮换分享令牌（旧分享地址立即失效）",
)
async def rotate_share(
    file_id: FileId,
    user: CurrentUserDep,
    service: FileServiceDep,
) -> FileShareOut:
    return await service.rotate_share(user=user, file_id=file_id)
