# TLS 证书（自签）

- `ca.crt`：客户端内置信任锚（PEM，可公开）
- `server.crt` / `server.key`：服务端证书与私钥（**不要提交**）
- 生成：`uv run --project apps/server python scripts/gen_tls.py --san-ip 1.12.238.52`
- 部署：把 `server.crt`/`server.key` 放到服务器 `deploy/tls/`（compose 挂载到 `/certs`），
  Caddy 用 `deploy/Caddyfile.tls` 指向同一对证书。
- 更换 CA 后必须重新构建客户端（把新 `ca.crt` 写入仓库 Secret `ROBOCHAT_CA_CERT`）。
