"""文件传输（M3-FILES）集成测试。

覆盖要点：
- 密文上传/下载往返、sha256 校验与响应头；
- 内容寻址缓存：同密文重复上传命中缓存、物理对象只落一份、删除按引用计数回收；
- 分享令牌：匿名凭令牌下载、旧令牌轮换后失效、无令牌的他人 404（fail-closed）；
- 配额与大小限制、空文件、文件名清洗、未认证访问。
"""

from __future__ import annotations

import asyncio
import hashlib
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from httpx import AsyncClient

from app.core.config import Settings
from app.core.db import get_sessionmaker
from app.core.storage import LocalDiskStorage
from app.modules.files import FileObject, FileService

API = "/api/v1"


async def _register(client: AsyncClient, username: str) -> dict[str, Any]:
    response = await client.post(
        f"{API}/auth/register", json={"username": username, "password": "password123"}
    )
    assert response.status_code == 201, response.text
    payload: dict[str, Any] = response.json()
    payload["headers"] = {"Authorization": f"Bearer {payload['tokens']['access_token']}"}
    return payload


async def _upload(
    client: AsyncClient,
    user: dict[str, Any] | None,
    data: bytes,
    *,
    filename: str = "report.pdf",
    content_type: str = "application/pdf",
    sha256: str | None = None,
) -> Any:
    headers = {"Content-Type": "application/octet-stream", **(user["headers"] if user else {})}
    return await client.post(
        f"{API}/files",
        params={
            "filename": filename,
            "sha256": sha256 or hashlib.sha256(data).hexdigest(),
            "content_type": content_type,
        },
        content=data,
        headers=headers,
    )


def _ciphertext(seed: str) -> bytes:
    return hashlib.sha256(seed.encode()).digest() * 4


def _stored_objects(settings: Settings) -> list[Path]:
    root = Path(settings.files_storage_root)
    return sorted(path for path in root.rglob("*") if path.is_file())


@pytest.mark.integration
async def test_upload_download_roundtrip(client: AsyncClient, test_settings: Settings) -> None:
    alice = await _register(client, "alice")
    payload = _ciphertext("alice-report")

    uploaded = await _upload(client, alice, payload, filename="季度报告.pdf")
    assert uploaded.status_code == 201, uploaded.text
    body = uploaded.json()
    assert body["cached"] is False
    assert body["file"]["filename"] == "季度报告.pdf"
    assert body["file"]["size"] == len(payload)
    assert body["file"]["ciphertext_sha256"] == hashlib.sha256(payload).hexdigest()
    assert body["share_token"]
    file_id = body["file"]["id"]

    downloaded = await client.get(f"{API}/files/{file_id}", headers=alice["headers"])
    assert downloaded.status_code == 200
    assert downloaded.content == payload
    assert downloaded.headers["content-type"] == "application/octet-stream"
    assert downloaded.headers["x-robochat-file-sha256"] == body["file"]["ciphertext_sha256"]
    assert "attachment" in downloaded.headers["content-disposition"]

    # 物理对象按密文 sha256 内容寻址
    sha = body["file"]["ciphertext_sha256"]
    expected_dir = Path(test_settings.files_storage_root) / "objects" / sha[:2]
    assert expected_dir.is_dir()
    assert any(path.name == sha for path in _stored_objects(test_settings))


@pytest.mark.integration
async def test_duplicate_upload_hits_cache(client: AsyncClient, test_settings: Settings) -> None:
    alice = await _register(client, "alice")
    payload = _ciphertext("same-bytes")

    first = await _upload(client, alice, payload)
    second = await _upload(client, alice, payload, filename="copy.pdf")

    assert first.status_code == 201
    assert first.json()["cached"] is False
    assert second.status_code == 201
    assert second.json()["cached"] is True
    # 两条记录共享同一个物理密文对象
    assert len(_stored_objects(test_settings)) == 1

    listing = await client.get(f"{API}/files", headers=alice["headers"])
    assert listing.status_code == 200
    assert len(listing.json()["items"]) == 2
    assert listing.json()["total_bytes"] == len(payload) * 2
    assert listing.json()["quota_bytes"] == test_settings.files_user_quota_bytes

    # 同一用户重复上传同名同密文独立文件：直接复用同一条缓存记录，不重复建行也不多扣配额
    same_again = await _upload(client, alice, payload, filename="report.pdf")
    assert same_again.status_code == 201
    assert same_again.json()["cached"] is True
    assert same_again.json()["file"]["id"] == first.json()["file"]["id"]
    assert len(_stored_objects(test_settings)) == 1
    listing_after = await client.get(f"{API}/files", headers=alice["headers"])
    assert len(listing_after.json()["items"]) == 2
    assert listing_after.json()["total_bytes"] == len(payload) * 2


@pytest.mark.integration
async def test_share_token_grants_anonymous_download(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    payload = _ciphertext("shared")
    uploaded = (await _upload(client, alice, payload)).json()
    file_id = uploaded["file"]["id"]
    share_token = uploaded["share_token"]

    # 其他登录用户没有令牌 → 404（不暴露文件是否存在）
    denied = await client.get(f"{API}/files/{file_id}", headers=bob["headers"])
    assert denied.status_code == 404
    assert denied.json()["code"] == "NOT_FOUND"

    # 匿名 + 正确令牌 → 200
    anonymous = await client.get(f"{API}/files/{file_id}", params={"share": share_token})
    assert anonymous.status_code == 200
    assert anonymous.content == payload

    # 错误令牌 → 404
    wrong = await client.get(f"{API}/files/{file_id}", params={"share": "not-the-token"})
    assert wrong.status_code == 404


@pytest.mark.integration
async def test_share_rotation_invalidates_old_token(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    payload = _ciphertext("rotate")
    uploaded = (await _upload(client, alice, payload)).json()
    file_id = uploaded["file"]["id"]

    rotated = await client.post(f"{API}/files/{file_id}/share", headers=alice["headers"])
    assert rotated.status_code == 200, rotated.text
    new_token = rotated.json()["share_token"]
    assert new_token != uploaded["share_token"]

    old = await client.get(f"{API}/files/{file_id}", params={"share": uploaded["share_token"]})
    assert old.status_code == 404
    fresh = await client.get(f"{API}/files/{file_id}", params={"share": new_token})
    assert fresh.status_code == 200

    # 非所有者不能轮换
    bob = await _register(client, "bob")
    denied = await client.post(f"{API}/files/{file_id}/share", headers=bob["headers"])
    assert denied.status_code == 403


@pytest.mark.integration
async def test_delete_reclaims_cache_only_after_last_reference(
    client: AsyncClient, test_settings: Settings
) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    payload = _ciphertext("delete-me")

    alice_file = (await _upload(client, alice, payload)).json()["file"]["id"]
    bob_upload = await _upload(client, bob, payload)
    assert bob_upload.status_code == 201
    assert bob_upload.json()["cached"] is True
    bob_file = bob_upload.json()["file"]["id"]
    assert len(_stored_objects(test_settings)) == 1

    assert (
        await client.delete(f"{API}/files/{alice_file}", headers=alice["headers"])
    ).status_code == 204
    # 还有 bob 的引用：物理对象保留，bob 仍可下载
    assert len(_stored_objects(test_settings)) == 1
    assert (await client.get(f"{API}/files/{bob_file}", headers=bob["headers"])).status_code == 200

    assert (
        await client.delete(f"{API}/files/{bob_file}", headers=bob["headers"])
    ).status_code == 204
    assert _stored_objects(test_settings) == []


@pytest.mark.integration
async def test_delete_requires_owner(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    file_id = (await _upload(client, alice, _ciphertext("owner-only"))).json()["file"]["id"]

    denied = await client.delete(f"{API}/files/{file_id}", headers=bob["headers"])
    assert denied.status_code == 403
    assert denied.json()["code"] == "FORBIDDEN"


@pytest.mark.integration
async def test_sha256_mismatch_rejected(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bad = await _upload(client, alice, _ciphertext("tampered"), sha256="0" * 64)
    assert bad.status_code == 422
    assert bad.json()["code"] == "VALIDATION_ERROR"


@pytest.mark.integration
async def test_empty_file_rejected(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    empty = await _upload(client, alice, b"")
    assert empty.status_code == 422


@pytest.mark.integration
async def test_size_limit_enforced(client: AsyncClient, test_settings: Settings) -> None:
    alice = await _register(client, "alice")
    test_settings.files_max_bytes = 8

    too_big = await _upload(client, alice, b"0123456789")
    assert too_big.status_code == 413
    assert too_big.json()["code"] == "PAYLOAD_TOO_LARGE"


@pytest.mark.integration
async def test_quota_exceeded(client: AsyncClient, test_settings: Settings) -> None:
    alice = await _register(client, "alice")
    test_settings.files_user_quota_bytes = 16

    first = await _upload(client, alice, b"0123456789")
    assert first.status_code == 201
    second = await _upload(client, alice, b"abcdefghij")
    assert second.status_code == 413
    assert second.json()["code"] == "QUOTA_EXCEEDED"
    assert second.json()["detail"]["quota_bytes"] == 16


@pytest.mark.integration
async def test_filename_sanitized(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    uploaded = await _upload(client, alice, _ciphertext("path"), filename="..\\..\\etc\\passwd")
    assert uploaded.status_code == 201
    assert uploaded.json()["file"]["filename"] == "passwd"


@pytest.mark.integration
async def test_upload_requires_auth(client: AsyncClient) -> None:
    response = await _upload(client, None, _ciphertext("anon"))
    assert response.status_code == 401


@pytest.mark.integration
async def test_metadata_endpoint_and_unknown_file(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    uploaded = (await _upload(client, alice, _ciphertext("meta"))).json()
    file_id = uploaded["file"]["id"]

    meta = await client.get(f"{API}/files/{file_id}/meta", headers=alice["headers"])
    assert meta.status_code == 200
    assert meta.json()["filename"] == "report.pdf"

    missing = await client.get(f"{API}/files/{uuid.uuid4()}", headers=alice["headers"])
    assert missing.status_code == 404


@pytest.mark.integration
async def test_global_disk_watermark_rejects_new_uploads(
    client: AsyncClient, test_settings: Settings
) -> None:
    """全局磁盘水位：超过后拒绝上传并带上 scope=server（M3-FILES-5）。"""
    test_settings.files_disk_high_watermark_bytes = 1024
    alice = await _register(client, "alice")
    payload = _ciphertext("watermark") * 10  # 1280 字节 > 水位

    response = await _upload(client, alice, payload)

    assert response.status_code == 413, response.text
    body = response.json()
    assert body["code"] == "QUOTA_EXCEEDED"
    assert body["detail"]["scope"] == "server"
    assert body["detail"]["quota_bytes"] == 1024


@pytest.mark.integration
async def test_expired_files_are_cleaned_up(client: AsyncClient, test_settings: Settings) -> None:
    """过期文件由清理任务软删并回收物理密文（M3-FILES-5）。"""
    alice = await _register(client, "alice")
    payload = _ciphertext("cleanup-expired")
    uploaded = await _upload(client, alice, payload)
    assert uploaded.status_code == 201, uploaded.text
    file_id = uuid.UUID(uploaded.json()["file"]["id"])

    async with get_sessionmaker()() as session:
        record = await session.get(FileObject, file_id)
        assert record is not None
        record.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        await session.commit()

    storage = await asyncio.to_thread(
        lambda: LocalDiskStorage(Path(test_settings.files_storage_root).resolve())
    )
    async with get_sessionmaker()() as session:
        cleaned = await FileService(session, test_settings, storage).cleanup_expired()
    assert cleaned == 1

    async with get_sessionmaker()() as session:
        record = await session.get(FileObject, file_id)
        assert record is not None and record.deleted_at is not None

    # 引用归零：物理密文对象被删除
    assert _stored_objects(test_settings) == []
