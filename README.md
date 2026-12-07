# RoboChat

[![CI](https://github.com/dasixasdw/RoboChat/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/dasixasdw/RoboChat/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/dasixasdw/RoboChat?include_prereleases&label=release)](https://github.com/dasixasdw/RoboChat/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

> 模块化、可扩展的桌面聊天软件：**IM 底座 + Bot/AI 扩展**。
> 同一套会话 / 消息模型承载「人 ↔ 人」与「人 ↔ Bot」对话——Bot 是会话中的一种主体（Principal），不是外挂功能。

RoboChat 是一个桌面端聊天应用：账号与会话、消息收发、实时长连接与离线同步构成 IM 底座；
Bot / AI 以「会话成员」的身份接入，支持流式回复、工具调用与本地扩展（Plugins / Skills / MCP）。
工程上采用**模块化单体 + 契约先行**的 Monorepo 结构，模块边界由 CI 强制检查。

## 功能特性

- **即时通讯**：单聊 / 群聊、会话内 `seq` 排序、幂等发送、已读回执、消息撤回、离线增量同步。
- **Bot / AI**：Bot 以真实 Principal 参与收发；流式回复、运行记录、取消 / 超时 / 重试，工具调用循环。
- **Bot 扩展**：`SKILL.md`、`plugin.json`、`mcp.json` 本地装载；MCP 支持 stdio / Streamable HTTP / SSE。
- **端到端加密**：ML-KEM-1024、X25519+ML-KEM-1024 混合 KEM、PolarLAC-256，也可关闭（`v=0` 明文）。
- **文件传输**：客户端加密上传、密文内容寻址缓存、分享地址、重复上传单缓存复用。
- **可观测性**：网络拓扑（主机 → 传输层 → 服务端 → 联系人）与 RTT / 吞吐遥测，root 管理中心。
- **工程化**：Pydantic 契约生成 OpenAPI / WS Schema / TS 类型，CI 防漂移；Windows 安装包与签名流水线。

## 下载安装

从 **[Releases](https://github.com/dasixasdw/RoboChat/releases)** 下载 Windows 安装包：

- 推荐 NSIS `*-setup.exe`：当前用户安装、免管理员，安装时自动把内置自签 CA 写入当前用户根证书存储；
- MSI 为机器级安装、需要 UAC；
- Release 同时提供服务端源码包 `robochat-server-src.tar.gz`（`apps/server` + `deploy` + `docs` + `scripts`），
  以及可选的 Windows 便携服务端 `robochat-server.exe`（SQLite 零依赖）。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 桌面客户端 | Tauri 2 + React 19 + TypeScript + Vite + Tailwind CSS |
| 客户端工程 | pnpm workspaces（hoisted 链接布局） |
| 服务端 | Python 3.13 + FastAPI + Pydantic v2 + SQLAlchemy 2（async）+ Alembic |
| 数据库 | PostgreSQL 16+（开发可用 SQLite 零依赖模式） |
| 缓存 / 事件 | Redis 7+（不可用时自动降级） |
| 实时通信 | 桌面端：自定义 TCP + TLS 1.3（X25519MLKEM768）；Web / 兼容：WebSocket `/ws` |
| 消息加密 | ML-KEM-1024 / X25519+ML-KEM-1024 混合 / PolarLAC-256 + HKDF + AES-256-GCM |
| 契约生成 | openapi-typescript（REST）+ JSON Schema → TypeScript（WS） |
| AI 接入 | OpenAI 兼容协议（DeepSeek / Qwen / OpenAI / vLLM 等），Ollama 兜底；MCP 客户端 |
| CI / 发布 | GitHub Actions：服务端、前端、契约、桌面构建与 Release |

## 项目结构

```text
RoboChat/
├── apps/
│   ├── desktop/                  # 桌面客户端（Tauri 2 + React 19）
│   │   ├── src/
│   │   │   ├── app/              #   路由、布局、导航
│   │   │   ├── pages/            #   chat / bots / files / network / admin / settings / ai / login
│   │   │   ├── features/         #   领域逻辑（聊天、Bot、文件、加密适配等）
│   │   │   └── shared/           #   通用组件、hooks、平台适配层
│   │   └── src-tauri/            #   Rust 壳层、Tauri 配置、安装器钩子、图标
│   ├── server/                   # 服务端（FastAPI 模块化单体）
│   │   ├── app/
│   │   │   ├── core/             #   配置 / DB / Redis / 事件总线 / 鉴权 / 存储 / 限流
│   │   │   ├── api/              #   路由聚合与鉴权依赖
│   │   │   └── modules/          #   18 个业务模块（见下）
│   │   ├── alembic/              #   数据库迁移
│   │   └── tests/                #   unit / integration / architecture
│   └── gateway/                  # 实验性 Rust WS 网关（显式 opt-in，不参与发布）
├── packages/
│   ├── shared/                   #   常量、错误模型、纯函数
│   ├── api-client/               #   REST 客户端 + 生成的 OpenAPI 类型
│   ├── ws-protocol/              #   WS 信封校验 + 生成的事件类型
│   ├── client-core/              #   平台无关连接 / 同步 / outbox / 缓存内核
│   └── ui/                       #   无业务设计系统组件
├── contracts/                    # 跨端契约（生成物，提交入库）
├── deploy/                       # Dockerfile、Compose、Caddy、TLS、systemd
├── docs/                         # 架构 / 协议 / 数据模型 / 构建 / 部署 / AI / 协作 / ADR
├── scripts/                      # 契约生成、构建、签名、开发与部署脚本
└── .github/workflows/            # CI 与发布流水线
```

服务端业务模块（`apps/server/app/modules/`）：

```text
admin · ai · audit · bots · conversations · extensions · files · identity · messages
network · notifications · presence · realtime · stickers · sync · todos · usage · users
```

模块之间只能通过 service 公共接口或领域事件通信，禁止跨模块引用内部实现；
该约束由 `apps/server/tests/architecture/test_module_boundaries.py` 在 CI 中强制检查。

## 环境要求

| 工具 | 要求 |
| --- | --- |
| Node.js | ≥ 22（建议 24 LTS） |
| pnpm | 10.x |
| Python | 3.13（由 uv 管理） |
| Rust | stable（MSVC 工具链，桌面端编译需要） |
| VS C++ 生成工具 + Windows SDK | Tauri Windows 构建必需 |
| WebView2 Runtime | Windows 10/11 通常内置，安装包会自动引导安装 |
| Docker（可选） | 本地启动 PostgreSQL / Redis，或构建服务端镜像 |

> 桌面端目前仅支持 Windows；服务端支持 Linux / Windows / Docker。
> 生产部署（HTTPS 反代、备份升级、安全基线）见 [docs/DEPLOY.md](docs/DEPLOY.md)。

## 快速开始

### 1. 安装依赖

```powershell
corepack enable
uv python install 3.13
pnpm install
uv sync --directory apps/server
```

Linux / macOS 使用同一组命令。

### 2. 启动服务端

**A. SQLite 零依赖模式（最快，无需 Docker）**

```powershell
pnpm dev:server:sqlite
```

```bash
# Linux / macOS
bash scripts/dev-server-sqlite.sh
```

- 服务地址：<http://127.0.0.1:8000>
- 健康检查：<http://127.0.0.1:8000/healthz>
- API 文档：<http://127.0.0.1:8000/api/v1/docs>

**B. PostgreSQL + Redis 模式（接近生产）**

```powershell
pnpm dev:infra                 # 需要先启动 Docker Desktop
Copy-Item apps/server/.env.example apps/server/.env
pnpm db:migrate
pnpm dev:server
```

Linux 下把 `Copy-Item` 换成 `cp apps/server/.env.example apps/server/.env`。

### 3. 启动桌面端

```powershell
pnpm dev:desktop               # Tauri 开发窗口（首次会编译 Rust）
# 或只跑前端：pnpm --filter @robochat/desktop dev
```

### 4. 配置 AI

桌面端登录后进入 **AI 助手**，填入服务商 API Key（如 `sk-...`）与模型名即可。
SK 只保存在本机安全存储中，每次请求经 `X-AI-API-Key` 头发给本地服务端；服务端不落库、不写日志。

服务端侧通过环境变量选择 Provider（默认 OpenAI，示例为 DeepSeek）：

```dotenv
AI_API_BASE_URL=https://api.deepseek.com/v1
AI_DEFAULT_MODEL=deepseek-chat
AI_PROVIDER_API_KEY=sk-...          # Bot 调用 Provider 的服务端凭证，不下发客户端
BOT_MASTER_KEY=<base64 32 字节>      # Bot E2EE 私钥主密钥
BOT_EXTENSIONS_DIR=extensions        # Bot 扩展目录（Skills / Plugins / MCP）
```

完整说明见 [docs/AI.md](docs/AI.md)。

### 5. 构建安装包

```powershell
pnpm build:desktop             # 未签名安装包
pnpm sign:dev-cert             # 先生成本地开发证书，再按脚本签名构建
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -Sign -CertThumbprint <SHA1>
```

产物位于 `apps/desktop/src-tauri/target/release/bundle/`（NSIS `*.exe` / MSI `*.msi`）。
安装器内置 WebView2 自动安装、旧实例关闭、当前用户免管理员安装与中文界面。
默认连接本机服务端 `http://127.0.0.1:8000`；连接远程服务器时构建前设置 `VITE_API_BASE_URL`。
完整构建与签名说明见 [docs/BUILD.md](docs/BUILD.md)。

## 常用命令

| 命令 | 说明 |
| --- | --- |
| `pnpm dev:infra` / `pnpm dev:infra:down` | 启动 / 停止本地 PostgreSQL + Redis |
| `pnpm dev:server` | 启动服务端（PostgreSQL + Redis） |
| `pnpm dev:server:sqlite` | 启动服务端（SQLite 零依赖） |
| `pnpm dev:desktop` | 启动 Tauri 桌面窗口 |
| `pnpm db:migrate` / `pnpm db:downgrade` | 执行 / 回退一次数据库迁移 |
| `pnpm contracts` / `pnpm contracts:check` | 生成契约 / 校验零漂移 |
| `pnpm test` / `pnpm verify` | 测试 / lint + typecheck + test + 契约校验 |
| `node scripts/smoke.mjs` | 服务端启动后的端到端冒烟（注册/登录/WS/登出） |
| `pnpm build:desktop` | 构建桌面安装包 |
| `pnpm server:portable` | 构建 Windows 便携服务端 exe（SQLite） |

## 配置说明

服务端配置全部通过环境变量注入，模板见 `apps/server/.env.example` 与 `deploy/.env.prod.example`。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL | 数据库连接；SQLite 用 `sqlite+aiosqlite:///./robochat-dev.db` |
| `REDIS_URL` | `redis://127.0.0.1:6379/0` | 缓存与事件；设 `disabled` 可关闭 |
| `JWT_SECRET` | — | 生产必填，至少 32 位随机串 |
| `AI_API_BASE_URL` / `AI_DEFAULT_MODEL` | OpenAI / `gpt-4o-mini` | Provider 与默认模型 |
| `AI_PROVIDER_API_KEY` | — | Bot 侧服务端凭证 |
| `BOT_MASTER_KEY` | — | Bot E2EE 私钥主密钥（缺失时 Bot 运行明确失败） |
| `BOT_EXTENSIONS_DIR` | `extensions` | Bot 扩展目录（`skills/`、`plugins/`、`mcp.json`） |
| `FILES_STORAGE_ROOT` | `storage` | 文件密文缓存目录 |
| `TCP_PORT` | `8001` | 自定义 TCP 传输端口 |

## 部署

生产环境使用 Docker Compose（PostgreSQL + Redis + 服务端 + TCP TLS 终端）：

```bash
cp deploy/.env.prod.example deploy/.env.prod        # 填 POSTGRES_PASSWORD / JWT_SECRET / AI_RUN_ENCRYPTION_KEY
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod build server
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod up -d postgres redis
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod \
  run --rm --no-deps --entrypoint alembic server upgrade head
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod up -d --no-deps server tcp-tls
curl http://127.0.0.1:8000/healthz
```

- 完整部署手册（HTTPS 反代、备份、升级回滚、安全基线）：[docs/DEPLOY.md](docs/DEPLOY.md)
- 从零重建（彻底清理后重新构建）：`sudo bash scripts/server-redeploy.sh`
- 服务端源码构建与单机编排：[docs/BUILD.md](docs/BUILD.md) §3

## 契约与代码生成

```text
服务端 Pydantic 模型（唯一事实源）
  ├─ scripts/export_contracts.py → contracts/openapi.json
  │                                  → packages/api-client/src/generated/schema.ts
  └───────────────────────────────→ contracts/ws-events.v1.json
                                     → packages/ws-protocol/src/generated.ts
```

协议变更流程：修改服务端 `schemas.py` → `pnpm contracts` → 一并提交生成物。
CI 的 `contracts` job 会重新生成并逐字节比对，漂移即失败。详见 [docs/collaboration.md](docs/collaboration.md)。

## 文档

| 文档 | 内容 |
| --- | --- |
| [架构设计](docs/architecture.md) | 总体架构、模块边界、消息链路、扩展点、实现状态 |
| [实时通信协议](docs/protocol.md) | REST / WS 协议、事件信封、`seq` 与幂等、流式回复、错误码 |
| [数据模型](docs/data-model.md) | ER 模型、表结构、序号不变量、迁移规范 |
| [AI 接入](docs/AI.md) | Provider、流式运行、工具调用、Bot 扩展（Plugins / Skills / MCP） |
| [构建与发布](docs/BUILD.md) | 环境要求、本地构建、代码签名、CI 发布、故障排查 |
| [正式部署](docs/DEPLOY.md) | 生产编排、HTTPS 反代、备份升级、安全基线 |
| [协作规范](docs/collaboration.md) | 目录所有权、分支 / PR / CI、契约变更流程 |
| [架构决策记录](docs/adr/) | 技术栈、模块化单体、桌面壳、包管理策略 |

## 参与贡献

- 提交规范、分支策略与 CI 门禁见 [docs/collaboration.md](docs/collaboration.md)；
- 架构相关决策请先提出 Issue 或补充 ADR；
- 契约与数据库迁移属于高冲突区，修改前请先阅读协作规范。

## 许可证

本项目采用 **[MIT License](LICENSE)**，可自由使用、修改与分发（含商业用途），只需保留版权声明与许可证文本。

第三方依赖与算法实现遵循各自许可证（例如 PQCP/openHiTLS 的 Mulan PSL v2，
详见 `packages/crypto/wasm/README.md` 与相应依赖的 LICENSE）。
