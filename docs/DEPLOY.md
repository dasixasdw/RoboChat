# 正式部署手册（生产环境）

> 适用：Ubuntu Server 24.04 LTS + 域名 + HTTPS，客户端为 Windows 桌面安装包。
> 仅想快速体验/内网测试，见 [BUILD.md](BUILD.md) §3 或测试包 README，不要用本文的生产配置。

## 0. 部署形态与前置条件

```
Internet ── 443/80 ──> Caddy（TLS 终止）── 127.0.0.1:8000 ──> robochat-server 容器
                                                              ├─ PostgreSQL 17（仅容器网络）
                                                              └─ Redis 8（仅容器网络，可选）
```

- 单台服务器即可；建议 **2 vCPU / 4 GB 内存** 起步，磁盘按文件量预留（文件密文在 `/data` 卷）。
- 需要一个域名（如 `chat.example.com`）并解析 A 记录到服务器公网 IP。
- 只对外开放 **22 / 80 / 443**；8000 只绑定回环，由反代访问。
- **单进程约束**：事件总线与 WebSocket 连接都在进程内，只能跑一个 server 实例，
  不要加 `uvicorn --workers`；横向扩展需要先把事件总线换成 Redis pub/sub（TODO M3-OPS）。
- 当前 Redis 仅作基础设施预留（限流/多实例尚未接入），业务不依赖它。

### 上线检查清单

- [ ] 域名解析生效，80/443 可从公网访问
- [ ] `deploy/.env.prod` 已生成强 `POSTGRES_PASSWORD` / `JWT_SECRET`，权限 600
- [ ] `docker compose ps` 中 postgres/redis/server 均 healthy
- [ ] `curl https://<域名>/healthz` 返回 200
- [ ] `alembic current` 等于 `alembic heads`
- [ ] 客户端安装包指向 `https://<域名>` 并可登录、收发消息、上传文件
- [ ] 备份任务（数据库 + 文件卷）已配置并验证过恢复
- [ ] 防火墙只开 22/80/443，8000 未暴露公网

---

## 1. 服务器初始化（Ubuntu 24.04）

```bash
sudo apt update && sudo apt -y upgrade
sudo apt -y install git curl ca-certificates ufw

# Docker + Compose 插件（Ubuntu 仓库版本足够）
sudo apt -y install docker.io docker-compose-v2
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"     # 重新登录后生效；或全程用 sudo docker

# 防火墙
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status verbose
```

如果 `apt` 没有 `docker-compose-v2`，改用 Docker 官方源安装
`docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin`，
之后命令仍是 `docker compose`（插件形式）。

## 2. 获取代码

```bash
sudo mkdir -p /srv/robochat && sudo chown "$USER":"$USER" /srv/robochat
git clone https://github.com/dasixasdw/RoboChat.git /srv/robochat
cd /srv/robochat
```

内网/不能直连 GitHub 时，可在构建机 `git archive` 打包上传后解压到 `/srv/robochat`。

## 3. 生成生产配置

```bash
cd /srv/robochat
cp deploy/.env.prod.example deploy/.env.prod
chmod 600 deploy/.env.prod

# 强密码（去掉 URL 特殊字符，避免 DATABASE_URL 转义问题）
POSTGRES_PASSWORD="$(openssl rand -base64 32 | tr -dc 'A-Za-z0-9' | cut -c1-32)"
JWT_SECRET="$(openssl rand -base64 48 | tr -d '\n')"
# AI run 输入/SK 的独立加密密钥（生产必填，不要复用 JWT_SECRET）
AI_RUN_ENCRYPTION_KEY="$(openssl rand -base64 48 | tr -d '\n')"

sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${POSTGRES_PASSWORD}|" deploy/.env.prod
sed -i "s|^JWT_SECRET=.*|JWT_SECRET=${JWT_SECRET}|" deploy/.env.prod
sed -i "s|^AI_RUN_ENCRYPTION_KEY=.*|AI_RUN_ENCRYPTION_KEY=${AI_RUN_ENCRYPTION_KEY}|" deploy/.env.prod

grep -E '^(POSTGRES_PASSWORD|JWT_SECRET|AI_RUN_ENCRYPTION_KEY)=' deploy/.env.prod | sed 's/=.*/=<已设置>/'
```

关键点：

- `JWT_SECRET` 至少 32 位；生产环境使用默认值会**启动失败**（配置层强制校验）。
- `AI_RUN_ENCRYPTION_KEY` **生产必填**（≥32 位、不要复用 JWT_SECRET）；未配置会启动失败，
  且它用于加密历史 AI run 的输入/SK，**一旦变更旧的 AI run 输入将无法解密**，请妥善备份。
- `FORWARDED_ALLOW_IPS` 默认只信任 `127.0.0.1,::1,172.16.0.0/12`（本机 Caddy 与 Docker 私网）；
  限流按客户端 IP 计数依赖该头，反代在其它网段时需显式追加对应 CIDR，不要改回 `*`。
- `deploy/.env.prod` 已被 `.gitignore` 忽略，不要提交、不要丢；丢失会导致所有人重新登录。
- 数据库密码只允许字母数字（脚本已处理），避免 `@ : /` 破坏 `DATABASE_URL`。

**Bot 扩展目录（v1.1.5，可选）**：服务端从 `BOT_EXTENSIONS_DIR` 扫描本地 Skills / Plugins / MCP，
未设置时按下列默认值运行：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `BOT_EXTENSIONS_DIR` | `/data/extensions` | 扩展根目录（`skills/`、`plugins/`、`mcp.json`、`mcp/`） |
| `BOT_MCP_STDIO_ENABLED` | `true` | 允许执行本地 stdio MCP 子进程 |
| `BOT_MCP_ALLOW_USER_STDIO` | `false` | 允许普通用户提交自定义 stdio 命令；生产保持 `false` |
| `BOT_MCP_STDIO_ALLOWLIST` | `npx,uvx,uv,node,python,python3,mcp-server` | 可执行文件白名单（逗号分隔，仅校验 basename） |
| `BOT_MCP_MAX_TIMEOUT_SECONDS` | `30` | 单次 MCP 握手/列表/调用超时上限（秒，≤120） |
| `BOT_MCP_ALLOW_PRIVATE_URLS` | `true` | HTTP/SSE MCP 是否允许访问本机/内网地址 |

`compose.prod.yml` 直接透传 `BOT_EXTENSIONS_DIR` / `BOT_MCP_STDIO_ENABLED` / `BOT_MCP_ALLOW_USER_STDIO`；
`BOT_MCP_STDIO_ALLOWLIST` / `BOT_MCP_MAX_TIMEOUT_SECONDS` / `BOT_MCP_ALLOW_PRIVATE_URLS` 未设置时取代码默认值
（即表中默认值），需要修改时在 compose 的 `server.environment` 中显式加一行（或用 `docker-compose.override.yml` 覆盖）。

`/data/extensions` 落在持久卷 `robochat_files_prod`（容器内 `/data`，实际卷名
`robochat-prod_robochat_files_prod`）上：需先把 `skills/`、`plugins/`、`mcp.json` 放进卷里
（只放在宿主机目录无效）。首次 `up -d` 建卷后可用一次性容器拷入（`/srv/robochat/extensions`
为宿主机扩展目录示例）：

```bash
docker run --rm -u 10001:10001 \
  -v robochat-prod_robochat_files_prod:/data \
  -v /srv/robochat/extensions:/src:ro \
  alpine sh -c 'mkdir -p /data/extensions && cp -a /src/. /data/extensions/'
```

- stdio MCP 需要容器内存在对应可执行文件（默认镜像为 `python:3.13-slim`，自带 `python`/`uv`/`uvx`，
  `node`/`npx` 需自行构建镜像）；生产建议保持 `BOT_MCP_ALLOW_USER_STDIO=false`，只用服务端目录里的可信扩展。
- 公网部署建议 `BOT_MCP_ALLOW_PRIVATE_URLS=false`，避免 MCP 探测访问内网。
- 改完扩展文件后，在桌面端 Bot 编辑页点「刷新服务端目录」或调用
  `POST /api/v1/bots/extensions/reload`（**无文件监听**，不会自动生效）。

## 4. 构建并启动

### 国内构建加速（可选）

若服务器访问 `pypi.org` 慢，在 `deploy/.env.prod` 增加：

```bash
PIP_INDEX_URL=https://mirrors.cloud.tencent.com/pypi/simple
UV_INDEX_URL=https://mirrors.cloud.tencent.com/pypi/simple
```

- `PIP_INDEX_URL`：镜像内 `pip install uv==0.12.12` 这一步（不设置会卡在 pypi.org 反复重试）；
- `UV_INDEX_URL`：`uv pip install` 安装服务端依赖（仍按 `uv.lock` 的 hash 校验）。

两者都由 `compose.prod.yml` 作为 build args 传给 `Dockerfile.server`；不设置时默认走官方 PyPI，CI/海外构建不受影响。



```bash
cd /srv/robochat
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod up -d --build
docker compose -f deploy/compose.prod.yml ps
```

首次部署执行数据库迁移（**不要**依赖自动建表；生产禁用 `AUTO_CREATE_TABLES`）：

```bash
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod \
  exec server alembic upgrade head
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod \
  exec server alembic current
```

验证：

```bash
curl -fsS http://127.0.0.1:8000/healthz
# {"status":"ok","name":"RoboChat","version":"1.1.5","environment":"prod"}
docker compose -f deploy/compose.prod.yml logs -f server
```

> 默认 `BIND_ADDR=127.0.0.1`：8000 只监听回环，公网无法直接访问。
> 不要在 `.env.prod` 里设置 `BIND_ADDR=0.0.0.0`，应当通过下面的反代暴露。

### 从零重建（彻底清理，⚠️ 不可恢复）

删除全部容器、网络、具名卷（Postgres / Redis / 文件与扩展目录）、本地镜像与构建缓存，再从零构建：

```bash
cd /srv/robochat
sudo bash scripts/server-redeploy.sh          # 交互确认；加 --yes 跳过
# 项目不在 /srv/robochat 时：PROJECT_DIR=/opt/robochat sudo bash scripts/server-redeploy.sh
```

脚本执行顺序：**清理 → `--no-cache` 构建 → 起 postgres/redis 并等 healthy → `alembic upgrade head` →
起 server/tcp-tls → healthz 校验 → 打印新的 root 初始密码**。它不会删 `deploy/.env.prod` 与 `deploy/tls/`。

手工执行时注意两点：

1. **迁移前必须先把 postgres 起起来**，否则一次性迁移容器里解析不到 `postgres` 主机名，
   会报 `Temporary failure in name resolution`：
   ```bash
   docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod up -d postgres redis
   docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod \
     run --rm --no-deps --entrypoint alembic server upgrade head
   ```
2. 卷被删后 `/data` 里的 `extensions/` 也一并消失，需要重新放入并调用
   `POST /api/v1/bots/extensions/reload`。

## 5. 配置 HTTPS 反代（Caddy）

安装（Ubuntu 24.04 仓库自带；若没有则用 Caddy 官方 apt 源）：

```bash
sudo apt -y install caddy
```

复制示例并改域名：

```bash
sudo cp deploy/Caddyfile.example /etc/caddy/Caddyfile
sudo sed -i 's/chat\.example\.com/<你的域名>/g' /etc/caddy/Caddyfile
sudo sed -i 's/admin@example\.com/<你的邮箱>/g' /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo systemctl status caddy --no-pager
```

Caddy 会自动申请并续期证书（要求 80/443 可达、DNS 已解析）。
验证：

```bash
curl -fsS https://<你的域名>/healthz
```

WebSocket：Caddy 自动处理 Upgrade，无需额外配置。
若使用 Nginx，见文末附录。

## 6. 构建并分发客户端

客户端服务端地址是**构建期注入**的，必须用正式域名重新构建：

```powershell
# Windows 构建机，仓库根目录
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -ApiBaseUrl https://<你的域名>
```

产物：`apps/desktop/src-tauri/target/release/bundle/nsis/RoboChat_1.0.0_x64-setup.exe`

- 正式分发建议代码签名：`-Sign -CertThumbprint <SHA1>`（先 `scripts/generate-dev-cert.ps1`
  或使用公司签名证书），否则 Windows SmartScreen 会提示未知发布者。
- 当前版本**没有自动更新**（M3-RELEASE 待做），升级需重新分发安装包。
- 客户端默认连接 `https://<域名>`，WS 自动使用 `wss://<域名>/ws`。
- 如后续增加 Web 客户端，需要把其域名加入服务端 `CORS_ORIGINS`。

## 7. 备份与恢复

数据库（每天一次 + 升级前一次）：

```bash
mkdir -p /srv/backup
docker compose -f /srv/robochat/deploy/compose.prod.yml \
  --env-file /srv/robochat/deploy/.env.prod \
  exec -T postgres pg_dump -U robochat robochat \
  | gzip > "/srv/backup/robochat-db-$(date +%F-%H%M).sql.gz"
```

文件密文卷（先确认卷名：`docker volume ls | grep files`）：

```bash
docker run --rm \
  -v robochat-prod_robochat_files_prod:/data:ro \
  -v /srv/backup:/backup \
  alpine tar czf "/backup/robochat-files-$(date +%F).tar.gz" -C /data .
```

用 cron 或 systemd timer 定时执行；建议保留 7 天日备 + 30 天周备，并定期演练恢复。

恢复步骤：`docker compose stop server` → 还原数据库与卷 → `docker compose start server` →
`curl /healthz` 验证。

## 8. 升级与回滚

### 8.1 手工升级（先迁移，再启动）

```bash
cd /srv/robochat
# 1) 先备份（见 §7）
# 2) 更新代码到目标版本
git fetch --tags && git checkout -f v0.1.x      # 或 git pull --ff-only
# 2.5) 新版本的生产必填变量：缺失会导致新镜像启动失败
grep -q '^AI_RUN_ENCRYPTION_KEY=..*' deploy/.env.prod || \
  printf 'AI_RUN_ENCRYPTION_KEY=%s\n' "$(openssl rand -base64 48 | tr -d '\n')" >> deploy/.env.prod
# 3) 用新代码构建镜像（或先 docker pull 预构建镜像）
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod build server
# 4) 用新镜像执行迁移，不启动新服务
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod \
  run --rm --no-deps --entrypoint alembic server upgrade head
# 5) 只重建 server
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod \
  up -d --no-deps --force-recreate server
# 6) 验证
curl -fsS https://<你的域名>/healthz
```

> 不要先 `up -d` 再迁移：新代码如果依赖新列，可能启动失败。
> 只有迁移是向后兼容的（加可空列、加表）时才适合这种顺序；破坏性变更请安排维护窗口。
>
> v1.1.5 的 Bot 扩展变量（`BOT_EXTENSIONS_DIR` / `BOT_MCP_*`）全部**可选**，不配置即旧行为；
> 但要启用扩展仍需显式挂载扩展目录（见 §3「Bot 扩展目录」）。

### 8.2 服务端源码部署（已取消流水线镜像）

Release 不再构建/推送 Docker 镜像，也不再通过 SSH 自动部署。服务端发布物改为
`robochat-server-src.tar.gz`（`apps/server` + `deploy` + `docs` + `scripts`），
在服务器上从源码构建：

```bash
tar xzf robochat-server-src.tar.gz
cd robochat-server
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod build server
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod \
  run --rm --no-deps --entrypoint alembic server upgrade head
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod up -d
```

`.env.prod` 与 `deploy/tls/` 不包含在源码包内，需沿用服务器上的现有文件。


### 8.3 回滚

```bash
# 1) 回滚镜像
docker tag robochat-server:<上一版> ghcr.io/<owner>/robochat-server:<当前 tag>
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod \
  up -d --no-deps --force-recreate server

# 2) 若迁移需要回退（确认可逆）
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod \
  run --rm --no-deps --entrypoint alembic server downgrade -1

# 3) 不可逆迁移：停止 server，按 §7 恢复数据库与文件卷，再启动
```

- 单实例重建期间会有数秒不可用，建议在低峰执行，并避开正在运行的 AI run。

## 9. 运行、监控与排障

| 项目 | 命令 / 位置 |
| --- | --- |
| 服务日志 | `docker compose -f deploy/compose.prod.yml logs -f server`（JSON 日志） |
| 健康检查 | `GET https://<域名>/healthz`（建议接入外部监控，30s 一次） |
| API 文档 | `https://<域名>/api/v1/docs`（生产可按需关闭） |
| 磁盘 | `df -h`、`docker system df`（文件密文卷增长） |
| 数据库 | `docker compose exec postgres psql -U robochat -d robochat` |
| 服务重启 | `docker compose restart server` |

常见问题：

1. **启动失败 `JWT_SECRET 必须在生产环境显式配置`**：`.env.prod` 未设置或未传入。
2. **启动失败 `AUTO_CREATE_TABLES 仅允许开发/测试`**：生产不要开启自动建表，用 Alembic。
3. **`文件存储目录不可用`**：`/data` 卷权限/挂载异常；容器以 uid 10001 运行，bind mount 需
   `sudo chown -R 10001:10001 <目录>`（具名卷无此问题）。
4. **健康检查通但客户端连不上**：检查 DNS、443、Caddy 证书、`VITE_API_BASE_URL` 是否为 https 域名。
5. **上传 413**：单次上限默认 32 MiB（`FILES_MAX_BYTES`），反代也要放宽 body 大小
   （Caddy 默认无限制；Nginx 需 `client_max_body_size`）。

## 10. root 管理员

服务端首次启动会自动创建 `root`（`is_superuser=true`），初始密码随机生成，
只写入容器内 `/data/root-initial-password`（权限 600）：

```bash
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod \
  exec server cat /data/root-initial-password
```

root 登录后可访问：

- `GET /api/v1/admin/presence`：全体在线用户；
- `GET /api/v1/admin/bots` / 桌面「管理中心」：全部 Bot；
- 普通用户的 Bot 详情/更新/删除接口对 root 放开 owner 校验。

密码文件只在本机可读，不会写入日志或数据库明文；请登录后尽快修改密码。

## 10. 安全基线

- 只开放 22/80/443；8000 绑回环；PostgreSQL/Redis 不对宿主机发布端口。
- SSH 使用密钥登录，禁用密码（`/etc/ssh/sshd_config`：`PasswordAuthentication no`）。
- `.env.prod` 权限 600，不入库；定期轮换 `POSTGRES_PASSWORD`（需同步改数据库密码）。
- 及时 `apt upgrade` 与重建镜像（依赖由 `uv.lock` / `pnpm-lock.yaml` 锁定）。
- 当前版本**没有内置限流与审计**（M3-OPS 待做），公网部署建议在反代层加
  IP 限流（Caddy 插件 / Nginx `limit_req`）并接入日志采集。
- E2EE：消息/文件是密文，服务端无法检索内容；但**元数据**（谁何时给谁发消息、文件名/大小）
  仍是明文，合规评估时需注意。
- Bot 扩展：stdio MCP 子进程继承服务端环境变量，`JWT_SECRET` / `BOT_MASTER_KEY` /
  `AI_PROVIDER_API_KEY` 等敏感值对受信扩展进程可见；只启用可信扩展，并保持
  `BOT_MCP_ALLOW_USER_STDIO=false`。

## 11. 附：Nginx 反代示例

```nginx
server {
    listen 80;
    server_name chat.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    http2 on;
    server_name chat.example.com;

    ssl_certificate     /etc/letsencrypt/live/chat.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/chat.example.com/privkey.pem;

    client_max_body_size 64m;   # 服务端单文件默认上限 32 MiB，留余量

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /ws {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }
}
```

证书可用 `certbot --nginx -d chat.example.com` 签发。

## 12. 不用 Docker 的原生部署（备选）

仓库提供 systemd 单元与安装说明：见 [`deploy/systemd/README.md`](../deploy/systemd/README.md)。
要点：Ubuntu 安装 `postgresql redis-server`，用 `uv sync --frozen` 安装依赖，
`DATABASE_URL` 指向本机 PostgreSQL，`FILES_STORAGE_ROOT=/var/lib/robochat/storage`，
`alembic upgrade head` 后由 systemd 托管，Caddy 配置与 §5 相同。

---

## 全站 HTTPS（自签证书）

1. 证书（与客户端内置 CA 匹配）放到宿主机：

   ```bash
   sudo mkdir -p /etc/robochat/tls
   sudo install -m 644 deploy/tls/server.crt /etc/robochat/tls/server.crt
   sudo install -m 600 deploy/tls/server.key  /etc/robochat/tls/server.key
   ```

2. 宿主机 Caddy 使用 `deploy/Caddyfile.tls`（443 终止 TLS，反代 `127.0.0.1:8000`；
   80 重定向到 HTTPS）。`systemctl reload caddy`。

3. 云安全组放行：**TCP 443**（HTTPS/WSS）、**TCP 8443**（自定义 TCP TLS）。

4. 客户端构建时 `VITE_API_BASE_URL=https://1.12.238.52`（仓库 `.env.production` 已设置）。
   桌面端启动时会把内置 CA 写入 **当前用户根证书存储**，WebView2 才会信任自签 HTTPS；
   TCP 8443 由 Go sidecar 用内置 CA 校验，互不影响。

5. 验证：

   ```bash
   curl --cacert deploy/tls/ca.crt https://1.12.238.52/healthz
   openssl s_client -connect 1.12.238.52:443 -groups X25519MLKEM768      -CAfile deploy/tls/ca.crt -servername 1.12.238.52 </dev/null 2>&1 | grep -E 'Verify return code|Server Temp Key'
   ```
