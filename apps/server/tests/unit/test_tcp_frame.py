"""自定义 TCP 帧协议单元测试（B 路线）。"""

from __future__ import annotations

import json
import struct
import zlib

import pytest

from app.modules.realtime.frame import (
    FLAG_COMPRESSED,
    HEADER,
    FrameBuffer,
    FrameError,
    decode_body,
    encode_frame,
)

MAX = 2 * 1024 * 1024


def _split_frame(frame: bytes) -> tuple[int, int, bytes]:
    length, flags = HEADER.unpack(frame[: HEADER.size])
    return length, flags, frame[HEADER.size :]


def test_encode_decode_roundtrip() -> None:
    payload = {"id": "e1", "type": "ping", "data": {"文本": "你好"}}
    frame = encode_frame(payload, compress_min_bytes=0)
    length, flags, body = _split_frame(frame)
    assert length == len(body)
    assert flags == 0
    assert decode_body(body, flags) == payload


def test_large_payload_is_compressed() -> None:
    payload = {"id": "e1", "type": "ping", "data": {"blob": "abcd" * 20000}}
    frame = encode_frame(payload, compress_min_bytes=1024)
    length, flags, body = _split_frame(frame)
    assert flags & FLAG_COMPRESSED
    assert length < len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode())
    assert decode_body(body, flags) == payload


def test_small_payload_not_compressed() -> None:
    payload = {"id": "e1", "type": "ping"}
    frame = encode_frame(payload, compress_min_bytes=1024)
    _, flags, _ = _split_frame(frame)
    assert flags == 0


def test_frame_buffer_partial_and_multiple_frames() -> None:
    first = encode_frame({"id": "a", "type": "ping"}, compress_min_bytes=0)
    second = encode_frame({"id": "b", "type": "ping"}, compress_min_bytes=0)
    buffer = FrameBuffer(max_frame_bytes=MAX)

    assert buffer.feed(first[:3]) == []  # 连头都没收全
    assert buffer.feed(first[3:7]) == []  # 头齐了，body 不够
    frames = buffer.feed(first[7:] + second)  # 剩余 body + 第二帧（粘包）
    assert len(frames) == 2
    assert [decode_body(body, flags)["id"] for flags, body in frames] == ["a", "b"]


def test_frame_buffer_rejects_oversized_length() -> None:
    buffer = FrameBuffer(max_frame_bytes=16)
    with pytest.raises(FrameError):
        buffer.feed(HEADER.pack(17, 0))


def test_decode_rejects_unknown_flags() -> None:
    with pytest.raises(FrameError):
        decode_body(b"{}", 0x02)


def test_decode_rejects_bad_json() -> None:
    with pytest.raises(FrameError):
        decode_body(b"not-json", 0)
    with pytest.raises(FrameError):
        decode_body(b"[1,2]", 0)


def test_decode_rejects_compressed_bomb() -> None:
    raw = b"a" * 10000
    compressed = zlib.compress(raw)
    with pytest.raises(FrameError):
        decode_body(compressed, FLAG_COMPRESSED, max_frame_bytes=1024)


def test_encode_rejects_payload_over_limit() -> None:
    with pytest.raises(FrameError):
        encode_frame({"id": "x" * 64}, max_frame_bytes=16)


def test_decode_rejects_truncated_compressed_body() -> None:
    payload = b"{}" * 100
    compressed = zlib.compress(payload)[:-4]
    with pytest.raises(FrameError):
        decode_body(compressed, FLAG_COMPRESSED)


def test_header_is_five_bytes() -> None:
    assert HEADER.size == 5
    assert struct.calcsize(">IB") == 5
