"""服务端 E2EE 信封 v2（与 `packages/crypto` 逐字节对齐，仅支持 ML-KEM）。

本模块只实现「Bot 作为服务端托管密钥的 E2EE 主体」所需的密码学原语：
- KEM：ML-KEM-768 / 1024（FIPS 203，`cryptography` 库）
- KDF：HKDF-SHA256
- AEAD：AES-256-GCM（12 字节 IV、128 位 tag、密文 || tag）
- Base64：标准编码（带填充）

协议契约（**不得修改**，逐条对齐 TypeScript `packages/crypto/src/envelope.ts`）：
- 信封：``{v: 2, alg, body: {iv, ct}, keys: {<id>: {kem_ct, iv, ct}}}``
- ``CONTEXT = "botchat/e2e/v2"``，``alg = "<KEM-LABEL>+HKDF-SHA256+AES-256-GCM"``
- 正文：直接用随机 32B DEK，AAD = ``utf8(f"{CONTEXT}|body|{alg}")``
- 包裹：``KEK = HKDF-SHA256(ikm=shared_secret, salt=utf8(f"{CONTEXT}|{alg}"),
  info=utf8(f"{CONTEXT}|wrap|{kem_id}|{recipient_id}"), length=32)``；
  AAD = ``utf8(f"{CONTEXT}|wrap|{alg}|{recipient_id}")``
- 公钥包：``{"v": 1, "keys": {"<kem_id>": "<b64 pk>"}}``；私钥字典：``{"<kem_id>": "<b64 sk>"}``

注意：
- PolarLAC 是实验性非标算法且无 Python 实现，本模块**不支持**；
- ML-KEM-512 也**不支持**：`cryptography` 出于安全下限（<128 位安全性）刻意未实现它，
  服务端无可用实现，因此 Bot 流量必须限定 **ML-KEM-768 / 1024**；
- 明文只在调用方（Bot runner）内存生命周期内存在，本模块不落盘、不打日志。
"""

from __future__ import annotations

import base64
import binascii
import json
import os
from dataclasses import dataclass
from typing import Any, Final

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import mlkem
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

CONTEXT: Final = "botchat/e2e/v2"
ALG_SUFFIX: Final = "+HKDF-SHA256+AES-256-GCM"
ENVELOPE_VERSION: Final = 2

_DEK_LEN: Final = 32
_IV_LEN: Final = 12

_KEM_LABELS: Final[dict[str, str]] = {
    "ml-kem-768": "ML-KEM-768",
    "ml-kem-1024": "ML-KEM-1024",
}
_KEM_IDS_BY_LABEL: Final[dict[str, str]] = {v: k for k, v in _KEM_LABELS.items()}


class E2eeError(Exception):
    """E2EE 信封加解密错误（对齐 TypeScript 的 `CryptoEnvelopeError`）。"""


@dataclass(frozen=True, slots=True)
class EncryptRecipient:
    """一个接收者：`user_id` 作为信封 `keys` 的键，`public_key_bundle` 是其多算法公钥包。"""

    user_id: str
    public_key_bundle: str


@dataclass(frozen=True, slots=True)
class E2eeIdentity:
    """KEM 身份：公钥包（可上报）与密钥种子字典（调用方负责安全存储）。

    `secret_keys` 的值是各 KEM 的 64 字节 keygen 种子的 base64（**不是**裸私钥字节），
    解密时由 `decapsulate` 用 `from_seed_bytes` 重建私钥。
    """

    public_key_bundle: str
    secret_keys: dict[str, str]


def algorithm_for_kem(kem_id: str) -> str:
    """返回信封 `alg` 字段，例如 `ML-KEM-768+HKDF-SHA256+AES-256-GCM`。"""
    return f"{_kem_label(kem_id)}{ALG_SUFFIX}"


def generate_keypair(kem_id: str) -> tuple[bytes, bytes]:
    """生成 KEM 密钥对，返回 `(public_key, secret_seed)`。

    `secret_seed` 是 64 字节的 FIPS 203 keygen 种子（`d || z`），可随时用
    `from_seed_bytes` 确定性重建私钥。`cryptography` 不提供 `from_private_bytes`，
    因此服务端以「种子」而非「裸私钥字节」作为可持久化/可恢复的密钥材料。
    """
    if kem_id == "ml-kem-768":
        seed = os.urandom(64)
        key_768 = mlkem.MLKEM768PrivateKey.from_seed_bytes(seed)
        return key_768.public_key().public_bytes_raw(), seed
    if kem_id == "ml-kem-1024":
        seed = os.urandom(64)
        key_1024 = mlkem.MLKEM1024PrivateKey.from_seed_bytes(seed)
        return key_1024.public_key().public_bytes_raw(), seed
    raise E2eeError(f"不支持的 KEM 算法：{kem_id}")


def encapsulate(kem_id: str, public_key: bytes) -> tuple[bytes, bytes]:
    """用公钥封装，返回 `(cipher_text, shared_secret)`。"""
    if kem_id == "ml-kem-768":
        shared_secret, cipher_text = mlkem.MLKEM768PublicKey.from_public_bytes(
            public_key
        ).encapsulate()
        return cipher_text, shared_secret
    if kem_id == "ml-kem-1024":
        shared_secret, cipher_text = mlkem.MLKEM1024PublicKey.from_public_bytes(
            public_key
        ).encapsulate()
        return cipher_text, shared_secret
    raise E2eeError(f"不支持的 KEM 算法：{kem_id}")


def decapsulate(kem_id: str, cipher_text: bytes, secret_seed: bytes) -> bytes:
    """用私钥解封装（`secret_seed` 为 64 字节 keygen 种子），返回 32 字节共享秘密。"""
    if kem_id == "ml-kem-768":
        return mlkem.MLKEM768PrivateKey.from_seed_bytes(secret_seed).decapsulate(cipher_text)
    if kem_id == "ml-kem-1024":
        return mlkem.MLKEM1024PrivateKey.from_seed_bytes(secret_seed).decapsulate(cipher_text)
    raise E2eeError(f"不支持的 KEM 算法：{kem_id}")


def hkdf_sha256(ikm: bytes, salt: bytes, info: bytes, length: int = _DEK_LEN) -> bytes:
    """HKDF-SHA256（RFC 5869），与 WebCrypto `deriveBits` 语义一致。"""
    return HKDF(algorithm=hashes.SHA256(), length=length, salt=salt, info=info).derive(ikm)


def serialize_public_key_bundle(public_keys: dict[str, bytes]) -> str:
    """把 KEM 公钥打包成服务端可存储的字符串 `{"v":1,"keys":{...}}`。"""
    keys = {kem_id: base64.b64encode(key).decode("ascii") for kem_id, key in public_keys.items()}
    return json.dumps({"v": 1, "keys": keys}, separators=(",", ":"))


def parse_public_key_bundle(raw: str) -> dict[str, bytes]:
    """解析公钥包，返回 `{kem_id: bytes}`。"""
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise E2eeError("公钥包不是合法 JSON") from exc
    if (
        not isinstance(parsed, dict)
        or parsed.get("v") != 1
        or not isinstance(parsed.get("keys"), dict)
    ):
        raise E2eeError("公钥包格式无效（需要 {v:1, keys:{...}}）")
    out: dict[str, bytes] = {}
    for kem_id, value in parsed["keys"].items():
        if not isinstance(value, str) or value == "":
            raise E2eeError(f"公钥包中 {kem_id} 的公钥无效")
        try:
            out[kem_id] = base64.b64decode(value, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise E2eeError(f"公钥包中 {kem_id} 的 Base64 无效") from exc
    return out


def create_identity(kem_ids: list[str]) -> E2eeIdentity:
    """为一组 KEM 算法生成身份（公钥包 + 私钥）。"""
    if not kem_ids:
        raise E2eeError("至少要生成一种 KEM 密钥")
    public_keys: dict[str, bytes] = {}
    secret_keys: dict[str, str] = {}
    for kem_id in kem_ids:
        public_key, secret_key = generate_keypair(kem_id)
        public_keys[kem_id] = public_key
        secret_keys[kem_id] = base64.b64encode(secret_key).decode("ascii")
    return E2eeIdentity(
        public_key_bundle=serialize_public_key_bundle(public_keys),
        secret_keys=secret_keys,
    )


def get_secret_key(secret_keys: dict[str, str], kem_id: str) -> bytes:
    """取出指定 KEM 的密钥种子（64 字节）；缺失时报错。"""
    value = secret_keys.get(kem_id)
    if value is None:
        raise E2eeError(f"本地缺少 {kem_id} 密钥种子")
    try:
        return base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise E2eeError(f"本地 {kem_id} 密钥种子 Base64 无效") from exc


def encrypt_message(
    plaintext: str,
    recipients: list[EncryptRecipient],
    kem_id: str,
) -> dict[str, Any]:
    """加密消息为 v2 信封；调用方自行把返回结果放入 REST/WS `content`。

    仅支持 ML-KEM；`kem_id` 必须是 `ml-kem-512 / ml-kem-768 / ml-kem-1024`。
    """
    if not recipients:
        raise E2eeError("至少需要一个接收者")
    seen: set[str] = set()
    for recipient in recipients:
        if not recipient.user_id:
            raise E2eeError("接收者 user_id 不能为空")
        if recipient.user_id in seen:
            raise E2eeError(f"接收者重复：{recipient.user_id}")
        seen.add(recipient.user_id)

    alg = algorithm_for_kem(kem_id)
    plaintext_bytes = plaintext.encode("utf-8")
    dek = os.urandom(_DEK_LEN)
    body_iv = os.urandom(_IV_LEN)
    body_ct = _aes_gcm_encrypt(dek, plaintext_bytes, body_iv, _body_aad(alg))

    keys: dict[str, dict[str, str]] = {}
    for recipient in recipients:
        bundle = parse_public_key_bundle(recipient.public_key_bundle)
        recipient_pk = bundle.get(kem_id)
        if recipient_pk is None:
            raise E2eeError(f"接收者 {recipient.user_id} 缺少 {kem_id} 公钥")
        try:
            cipher_text, shared_secret = encapsulate(kem_id, recipient_pk)
        except ValueError as exc:
            raise E2eeError(f"接收者 {recipient.user_id} 的 {kem_id} 公钥无效") from exc
        kek = hkdf_sha256(
            shared_secret,
            f"{CONTEXT}|{alg}".encode(),
            f"{CONTEXT}|wrap|{kem_id}|{recipient.user_id}".encode(),
        )
        wrap_iv = os.urandom(_IV_LEN)
        wrapped_dek = _aes_gcm_encrypt(kek, dek, wrap_iv, _wrap_aad(alg, recipient.user_id))
        keys[recipient.user_id] = {
            "kem_ct": base64.b64encode(cipher_text).decode("ascii"),
            "iv": base64.b64encode(wrap_iv).decode("ascii"),
            "ct": base64.b64encode(wrapped_dek).decode("ascii"),
        }

    return {
        "v": ENVELOPE_VERSION,
        "alg": alg,
        "body": {
            "iv": base64.b64encode(body_iv).decode("ascii"),
            "ct": base64.b64encode(body_ct).decode("ascii"),
        },
        "keys": keys,
    }


def decrypt_message(
    envelope: dict[str, Any],
    self_id: str,
    secret_keys: dict[str, str],
) -> str:
    """解密 v2 信封为 UTF-8 文本；找不到自己密钥或认证失败都会抛错。"""
    if envelope.get("v") != ENVELOPE_VERSION:
        raise E2eeError(f"不支持的信封版本：{envelope.get('v')}")
    alg = envelope.get("alg")
    if not isinstance(alg, str):
        raise E2eeError("信封缺少 alg")
    kem_id = _resolve_kem_id(alg)

    keys = envelope.get("keys")
    if not isinstance(keys, dict):
        raise E2eeError("信封缺少 keys")
    wrapped = keys.get(self_id)
    if not isinstance(wrapped, dict):
        raise E2eeError("信封中没有当前用户的密钥")

    kem_ct = _decode_b64_field(wrapped, "kem_ct")
    wrap_iv = _decode_b64_field(wrapped, "iv")
    wrapped_dek = _decode_b64_field(wrapped, "ct")

    try:
        shared_secret = decapsulate(kem_id, kem_ct, get_secret_key(secret_keys, kem_id))
    except ValueError as exc:
        raise E2eeError("KEM 解封装失败（密文或密钥长度无效）") from exc
    kek = hkdf_sha256(
        shared_secret,
        f"{CONTEXT}|{alg}".encode(),
        f"{CONTEXT}|wrap|{kem_id}|{self_id}".encode(),
    )
    dek = _aes_gcm_decrypt(kek, wrapped_dek, wrap_iv, _wrap_aad(alg, self_id))

    body = envelope.get("body")
    if not isinstance(body, dict):
        raise E2eeError("信封缺少 body")
    body_iv = _decode_b64_field(body, "iv")
    body_ct = _decode_b64_field(body, "ct")
    plaintext = _aes_gcm_decrypt(dek, body_ct, body_iv, _body_aad(alg))
    try:
        return plaintext.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise E2eeError("解密后的消息不是合法 UTF-8 文本") from exc


# --------------------------------------------------------------------------- 内部


def _kem_label(kem_id: str) -> str:
    label = _KEM_LABELS.get(kem_id)
    if label is None:
        raise E2eeError(f"不支持的 KEM 算法：{kem_id}")
    return label


def _resolve_kem_id(alg: str) -> str:
    if not alg.endswith(ALG_SUFFIX):
        raise E2eeError(f"不支持的加密算法：{alg}")
    label = alg[: -len(ALG_SUFFIX)]
    kem_id = _KEM_IDS_BY_LABEL.get(label)
    if kem_id is None:
        raise E2eeError(f"不支持的加密算法：{alg}")
    return kem_id


def _body_aad(alg: str) -> bytes:
    return f"{CONTEXT}|body|{alg}".encode()


def _wrap_aad(alg: str, recipient_id: str) -> bytes:
    return f"{CONTEXT}|wrap|{alg}|{recipient_id}".encode()


def _aes_gcm_encrypt(key: bytes, plaintext: bytes, iv: bytes, aad: bytes) -> bytes:
    return AESGCM(key).encrypt(iv, plaintext, aad)


def _aes_gcm_decrypt(key: bytes, ciphertext: bytes, iv: bytes, aad: bytes) -> bytes:
    if len(iv) != _IV_LEN:
        raise E2eeError(f"AES-GCM IV 长度必须为 {_IV_LEN} 字节")
    try:
        return AESGCM(key).decrypt(iv, ciphertext, aad)
    except (InvalidTag, ValueError) as exc:
        raise E2eeError("AES-GCM 认证失败（密文被篡改或密钥不匹配）") from exc


def _decode_b64_field(obj: dict[str, Any], field: str) -> bytes:
    value = obj.get(field)
    if not isinstance(value, str) or not value:
        raise E2eeError(f"信封字段 {field} 无效")
    try:
        return base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise E2eeError(f"信封字段 {field} 不是合法 Base64") from exc


__all__ = [
    "ALG_SUFFIX",
    "CONTEXT",
    "ENVELOPE_VERSION",
    "E2eeError",
    "E2eeIdentity",
    "EncryptRecipient",
    "algorithm_for_kem",
    "create_identity",
    "decapsulate",
    "decrypt_message",
    "encapsulate",
    "encrypt_message",
    "generate_keypair",
    "get_secret_key",
    "hkdf_sha256",
    "parse_public_key_bundle",
    "serialize_public_key_bundle",
]
