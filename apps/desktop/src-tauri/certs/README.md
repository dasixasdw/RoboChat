# 客户端内置 CA

`ca.crt` 是客户端 TLS 信任锚（PEM）。它必须与服务器 `deploy/tls/server.crt` 的签发 CA 一致。

- 本地构建：运行 `uv run --project apps/server python scripts/gen_tls.py` 生成演示 CA，
  或把你自己的 `ca.crt` 复制到本目录；
- CI 发布：仓库 Secret `ROBOCHAT_CA_CERT`（PEM 文本）会在 Release 构建前写入本目录并覆盖；
- 仓库中提交的 `ca.crt` 仅用于开发/CI 编译占位；生产发布请务必设置 Secret，
  否则客户端不会信任你的服务器证书。
