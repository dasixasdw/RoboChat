#!/usr/bin/env python3
"""生成 RoboChat 自签 TLS 证书（CA + 服务器证书）。

用法（在仓库根目录执行，使用服务端 venv 的 Python）：

    uv run --directory apps/server python ../../scripts/gen_tls.py \
        --san-ip 1.12.238.52 --san-dns chat.local

产物：
    deploy/tls/ca.crt        CA 证书（客户端内置信任锚）
    deploy/tls/ca.key        CA 私钥（务必离线保存，不要提交生产环境）
    deploy/tls/server.crt    服务器证书（SAN 含 IP/域名）
    deploy/tls/server.key    服务器私钥（600 权限）
    apps/desktop/src-tauri/certs/ca.crt   客户端编译时内置的 CA

说明：仓库里提交的是**课程演示用**自签证书；生产环境请重新生成，
并用新的 CA 重新构建客户端（否则客户端不信任新证书）。
"""

from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import ipaddress
import os
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID


def _write(path: Path, data: bytes, mode: int = 0o644) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    with contextlib.suppress(OSError):
        os.chmod(path, mode)


def _build_ca(
    now: dt.datetime,
    san_ip: str | None = None,
    san_dns: str | None = None,
) -> tuple[rsa.RSAPrivateKey, x509.Certificate]:
    key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
    subject = x509.Name(
        [
            x509.NameAttribute(NameOID.COMMON_NAME, "RoboChat Internal CA"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "RoboChat"),
        ]
    )
    builder = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(minutes=5))
        .not_valid_after(now + dt.timedelta(days=3650))
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=False,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=True,
                crl_sign=True,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
    )
    # 强制 NameConstraints：即使自签 CA 私钥泄露，也无法为任意公网域名签发有效证书
    permitted: list[x509.GeneralName] = []
    if san_ip:
        permitted.append(x509.IPAddress(ipaddress.ip_network(san_ip, strict=False)))
    if san_dns:
        permitted.append(x509.DNSName(san_dns))
    if permitted:
        builder = builder.add_extension(
            x509.NameConstraints(permitted_subtrees=permitted, excluded_subtrees=None),
            critical=True,
        )
    cert = builder.sign(key, hashes.SHA256())
    return key, cert


def _build_server(
    ca_key: rsa.RSAPrivateKey,
    ca_cert: x509.Certificate,
    now: dt.datetime,
    san_ip: str | None,
    san_dns: str | None,
    days: int = 825,
) -> tuple[rsa.RSAPrivateKey, x509.Certificate]:
    key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
    subject = x509.Name(
        [
            x509.NameAttribute(NameOID.COMMON_NAME, "RoboChat Server"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "RoboChat"),
        ]
    )
    sans: list[x509.GeneralName] = []
    if san_ip:
        sans.append(x509.IPAddress(ipaddress.ip_address(san_ip)))
    if san_dns:
        sans.append(x509.DNSName(san_dns))

    builder = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(ca_cert.subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(minutes=5))
        .not_valid_after(now + dt.timedelta(days=days))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=False,
                key_encipherment=True,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=False,
                crl_sign=False,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .add_extension(x509.ExtendedKeyUsage([x509.oid.ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
    )
    if sans:
        builder = builder.add_extension(x509.SubjectAlternativeName(sans), critical=False)
    return key, builder.sign(ca_key, hashes.SHA256())


def main() -> None:
    parser = argparse.ArgumentParser(description="生成 RoboChat 自签 TLS 证书")
    parser.add_argument("--out-dir", default="deploy/tls")
    parser.add_argument("--client-ca", default="apps/desktop/src-tauri/certs/ca.crt")
    parser.add_argument("--san-ip", default="1.12.238.52")
    parser.add_argument("--san-dns", default="chat.local")
    parser.add_argument("--days", type=int, default=825)
    args = parser.parse_args()

    out = Path(args.out_dir)
    now = dt.datetime.now(dt.UTC)

    ca_key, ca_cert = _build_ca(now, args.san_ip, args.san_dns)
    server_key, server_cert = _build_server(
        ca_key, ca_cert, now, args.san_ip, args.san_dns, days=args.days
    )

    ca_pem = ca_cert.public_bytes(serialization.Encoding.PEM)
    server_pem = server_cert.public_bytes(serialization.Encoding.PEM)
    key_pem = server_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.TraditionalOpenSSL,
        encryption_algorithm=serialization.NoEncryption(),
    )
    ca_key_pem = ca_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.TraditionalOpenSSL,
        encryption_algorithm=serialization.NoEncryption(),
    )

    _write(out / "ca.crt", ca_pem)
    _write(out / "ca.key", ca_key_pem, 0o600)
    _write(out / "server.crt", server_pem)
    _write(out / "server.key", key_pem, 0o600)
    _write(Path(args.client_ca), ca_pem)

    print("generated:")
    for path in (out / "ca.crt", out / "ca.key", out / "server.crt", out / "server.key", Path(args.client_ca)):
        print(f"  {path}")
    print(f"SAN: IP={args.san_ip} DNS={args.san_dns}; server cert valid until {server_cert.not_valid_after_utc}")
    print("CA SHA256:", ca_cert.fingerprint(hashes.SHA256()).hex())


if __name__ == "__main__":
    main()
