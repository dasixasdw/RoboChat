"""个人表情包（保存/列表/删除）集成测试。"""

from __future__ import annotations

import hashlib
from typing import Any

import pytest
from httpx import AsyncClient

API = "/api/v1"


async def _register(client: AsyncClient, username: str) -> dict[str, Any]:
    response = await client.post(
        f"{API}/auth/register", json={"username": username, "password": "password123"}
    )
    assert response.status_code == 201, response.text
    payload: dict[str, Any] = response.json()
    payload["headers"] = {"Authorization": f"Bearer {payload['tokens']['access_token']}"}
    return payload


async def _create_group(
    client: AsyncClient, owner: dict[str, Any], members: list[dict[str, Any]]
) -> str:
    response = await client.post(
        f"{API}/conversations",
        json={
            "type": "group",
            "title": "表情包测试群",
            "member_ids": [m["user"]["id"] for m in members],
        },
        headers=owner["headers"],
    )
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


def _ciphertext(seed: str) -> bytes:
    return hashlib.sha256(seed.encode()).digest() * 8


async def _upload_image(
    client: AsyncClient,
    user: dict[str, Any],
    *,
    seed: str = "img",
    conversation_id: str | None = None,
    filename: str = "pic.png",
    content_type: str = "image/png",
    image_format: str = "png",
    width: int = 640,
    height: int = 480,
) -> Any:
    data = _ciphertext(seed)
    params: dict[str, str | int] = {
        "filename": filename,
        "sha256": hashlib.sha256(data).hexdigest(),
        "content_type": content_type,
        "image_format": image_format,
        "image_width": width,
        "image_height": height,
    }
    if conversation_id is not None:
        params["conversation_id"] = conversation_id
    return await client.post(
        f"{API}/files",
        params=params,
        content=data,
        headers={"Content-Type": "application/octet-stream", **user["headers"]},
    )


@pytest.mark.integration
async def test_save_sticker_is_idempotent(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    uploaded = await _upload_image(client, alice)
    assert uploaded.status_code == 201, uploaded.text
    source_file_id = uploaded.json()["file"]["id"]

    first = await client.post(
        f"{API}/stickers",
        json={"source_file_id": source_file_id},
        headers=alice["headers"],
    )
    second = await client.post(
        f"{API}/stickers",
        json={"source_file_id": source_file_id},
        headers=alice["headers"],
    )

    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    assert first.json()["id"] == second.json()["id"]
    assert first.json()["account_id"] == alice["user"]["id"]
    assert first.json()["file_id"] != source_file_id
    assert first.json()["format"] == "png"

    listing = await client.get(f"{API}/stickers", headers=alice["headers"])
    assert listing.status_code == 200
    assert listing.json()["total"] == 1


@pytest.mark.integration
async def test_gif_can_be_saved_as_sticker(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    uploaded = await _upload_image(
        client,
        alice,
        seed="gif",
        filename="motion.gif",
        content_type="image/gif",
        image_format="gif",
    )
    assert uploaded.status_code == 201, uploaded.text
    assert uploaded.json()["file"]["image_format"] == "gif"

    saved = await client.post(
        f"{API}/stickers",
        json={"source_file_id": uploaded.json()["file"]["id"]},
        headers=alice["headers"],
    )
    assert saved.status_code == 201, saved.text
    assert saved.json()["format"] == "gif"


@pytest.mark.integration
async def test_stickers_are_account_isolated(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    source_file_id = (await _upload_image(client, alice)).json()["file"]["id"]
    saved = await client.post(
        f"{API}/stickers",
        json={"source_file_id": source_file_id},
        headers=alice["headers"],
    )
    sticker_id = saved.json()["id"]

    bob_list = await client.get(f"{API}/stickers", headers=bob["headers"])
    assert bob_list.json()["total"] == 0
    denied_delete = await client.delete(f"{API}/stickers/{sticker_id}", headers=bob["headers"])
    assert denied_delete.status_code == 404


@pytest.mark.integration
async def test_delete_sticker_keeps_source_file(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    uploaded = await _upload_image(client, alice)
    source_file_id = uploaded.json()["file"]["id"]
    saved = await client.post(
        f"{API}/stickers",
        json={"source_file_id": source_file_id},
        headers=alice["headers"],
    )
    sticker_id = saved.json()["id"]

    deleted = await client.delete(f"{API}/stickers/{sticker_id}", headers=alice["headers"])
    assert deleted.status_code == 204
    source_download = await client.get(f"{API}/files/{source_file_id}", headers=alice["headers"])
    assert source_download.status_code == 200
    assert (await client.get(f"{API}/stickers", headers=alice["headers"])).json()["total"] == 0


@pytest.mark.integration
async def test_save_requires_conversation_membership(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bob = await _register(client, "bob")
    carol = await _register(client, "carol")
    conversation_id = await _create_group(client, alice, [bob])
    source_file_id = (await _upload_image(client, alice, conversation_id=conversation_id)).json()[
        "file"
    ]["id"]

    denied = await client.post(
        f"{API}/stickers",
        json={"source_file_id": source_file_id},
        headers=carol["headers"],
    )
    assert denied.status_code == 403


@pytest.mark.integration
async def test_non_image_cannot_be_saved(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    data = _ciphertext("plain-file")
    uploaded = await client.post(
        f"{API}/files",
        params={
            "filename": "note.pdf",
            "sha256": hashlib.sha256(data).hexdigest(),
            "content_type": "application/pdf",
        },
        content=data,
        headers={"Content-Type": "application/octet-stream", **alice["headers"]},
    )
    file_id = uploaded.json()["file"]["id"]
    response = await client.post(
        f"{API}/stickers", json={"source_file_id": file_id}, headers=alice["headers"]
    )
    assert response.status_code == 422


@pytest.mark.integration
async def test_sticker_count_limit(client: AsyncClient, test_settings: Any) -> None:
    test_settings.sticker_max_per_account = 1
    alice = await _register(client, "alice")
    first = (await _upload_image(client, alice, seed="one")).json()["file"]["id"]
    second = (await _upload_image(client, alice, seed="two")).json()["file"]["id"]
    first_save = await client.post(
        f"{API}/stickers", json={"source_file_id": first}, headers=alice["headers"]
    )
    assert first_save.status_code == 201
    overflow = await client.post(
        f"{API}/stickers", json={"source_file_id": second}, headers=alice["headers"]
    )
    assert overflow.status_code == 422


@pytest.mark.integration
async def test_upload_validates_image_format_and_dimensions(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    bad_format = await _upload_image(client, alice, image_format="bmp", filename="pic.bmp")
    assert bad_format.status_code == 422
    bad_mime = await _upload_image(client, alice, content_type="image/bmp", filename="pic.bmp")
    assert bad_mime.status_code == 422


@pytest.mark.integration
async def test_sticker_save_requires_login(client: AsyncClient) -> None:
    alice = await _register(client, "alice")
    file_id = (await _upload_image(client, alice)).json()["file"]["id"]
    response = await client.post(f"{API}/stickers", json={"source_file_id": file_id})
    assert response.status_code == 401
