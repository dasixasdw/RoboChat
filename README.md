# RoboChat

[![CI](https://github.com/dasixasdw/RoboChat/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/dasixasdw/RoboChat/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/dasixasdw/RoboChat?include_prereleases&label=release)](https://github.com/dasixasdw/RoboChat/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

> 模块化、可扩展的桌面聊天软件：**IM 底座 + Bot/AI 扩展**。
> 同一套会话/消息模型承载「人 ↔ 人」与「人 ↔ Bot」对话；Bot 是会话中的一种主体（Principal），不是外挂功能。

RoboChat 是一个桌面端聊天应用：账号与会话、消息收发、实时长连接与离线同步构成 IM 底座；
Bot/AI 以「会话成员」的身份接入，支持流式回复与后续的工具调用扩展。工程上采用模块化单体 + 契约先行的 Monorepo 结构，便于维护与后续拆分。

## 下载安装

从 **[Releases](https://github.com/dasixasdw/RoboChat/releases)** 下载 Windows 安装包：
推荐 NSIS `*-setup.exe`（当前用户安装、免管理员，安装时自动把内置自签 CA 写入当前用户根证书存储）；
MSI 为机器级安装、需 UAC。
Release 同时提供服务端源码包 `robochat-server-src.tar.gz`（`apps/server` + `deploy` + `docs` + `scripts`），
在服务器上按 [docs/DEPLOY.md](docs/DEPLOY.md) 用 `docker compose build server` 构建；**不再提供 Docker 镜像离线包**。
Windows 便携服务端 `robochat-server.exe`（SQLite 零依赖）仍作为可选资产提供。

---

## 当前状态

**M0–M3 已完成，M4 增量能力部分合入 `main`**：Monorepo、认证链路、数据模型与迁移、实时通信契约、
契约生成流水线、桌面端、安装与签名流水线、CI 均已落地并有自动化验证。

- **M1 已完成**：服务端 conversations / messages / realtime / sync、会话内权限矩阵、E2EE 公钥分发与密文信封、
  桌面聊天 UI（会话列表/消息流/输入框/本地缓存/断线重连）、client-core（连接状态机、串行同步、outbox）、
  M1-SEC 客户端安全存储，以及 E2E（消息收发、断线重连补拉、E2EE）均已完成并在 CI 覆盖。
- **M2 已完成**：AI 流式运行与运行记录、`presence` 在线状态、`bots` 模块（Bot/BotKey CRUD、密钥托管、
  会话绑定、`@bot`/全部消息/指令触发策略）、Bot 管理与会话内流式 UI；Bot 以真实 Principal 参与 E2EE，
  运行由服务端自动定稿（缺密钥时明确失败，不回退成静默等待）。
- **M3 主体已完成**：群聊（服务端 + 客户端主体）、文件传输、会话内文件主链路、通知、usage、
  REST/WS 限流（按客户端 IP）、审计日志、事件重试/死信、请求体上限、上传配额并发控制与 sync N+1。
  自动更新、托盘角标、发布加固与部分客户端细节仍在进行。
- **M3/M4 增量（2026-12-07）**：网络连接可视化 `/network`、图片消息与个人表情包、撤回/已读/RTT、
  root 管理员（随机初始密码 + 管理中心）、安装界面品牌化 + 自签 CA 自动安装、
  E2EE 可选模式（自动 / ML-KEM-1024 / X25519+ML-KEM-1024 混合 / PolarLAC-256 / 关闭）。
- **验证快照（2026-12-07）**：服务端 **332 tests**、桌面端 **525 tests**（60 个测试文件）、crypto **26 tests**，
  主分支 CI **8/8 success**（含 Desktop shell Rust、Contracts、E2E、E2EE）。完整任务状态见 **[TODO.md](TODO.md)**。

| 已完成 | 进行中 / 待开发（详见 TODO.md） |
| --- | --- |
| Monorepo 工程底座（pnpm workspace + uv + CI） | 🚧 M3 发布侧：自动更新、托盘角标、强制签名、指标/告警 |
| 服务端 core（配置、日志、DB、Redis 降级、事件总线（重试/死信）、任务队列、存储抽象、REST/WS 限流） | 🚧 M3 客户端细节：群资料编辑 UI、被移出/退群后的输入禁用与清理 |
| 认证：注册、登录、JWT、refresh 轮换、单端登录、登出 | ⬜ M4：RAG 知识库、MCP 外部工具、多 Bot 编排、多端复用 |
| 用户资料与 Principal 主体抽象、root 管理员（用户搜索/在线筛选/全部 Bot） | ⬜ 管理端跨用户用量查询 |
| 数据模型与 Alembic 迁移（含 `users.public_key` E2EE 扩展、bots/audit 表） | ⬜ SQLite 迁移 CI（迁移本身已兼容，缺 CI 覆盖） |
| M1 服务端：conversations / messages / realtime / sync、群聊、会话内权限矩阵、E2EE 密文信封与公钥分发 | |
| M1 桌面端：会话列表、消息流、输入框、发送状态、本地缓存、断线重连、E2EE 算法设置 | |
| M2 AI / 运行记录：OpenAI-compatible Provider、流式 Run、取消/超时/重试、`ai_runs` 与独立 worker | |
| M2 Bot / presence：Bot CRUD + 密钥托管、会话绑定与触发策略、在线状态与 `presence.update` 广播 | |
| M3 群聊：建群、成员邀请/移除/角色、群发加密、成员事件；服务端群资料字段 | |
| M3 文件：独立文件传输（AES-256-GCM、内容寻址缓存、分享地址、`/files` 页面）与会话内文件主链路 | |
| M3 通知 / usage：未读聚合、桌面通知、窗口角标、token 计量、月度配额与设置页用量 | |
| M3-OPS：REST/WS 限流（按 IP）、审计日志、事件重试/死信、请求体上限、上传配额行锁 | |
| 契约流水线：OpenAPI + WS Schema → TypeScript 类型，CI 防漂移 | |
| 安装与分发：MSI/NSIS、WebView2 自动安装、自签 CA 自动安装/卸载、Draft Release | |
| 网络连接可视化：`/network` 拓扑页 + `GET /api/v1/network/overview` | |
| 图片消息 / 个人表情包（sticker 表 + 发送/渲染/收藏） | |
| E2EE 模式：ML-KEM-1024 / X25519+ML-KEM-1024 混合 / PolarLAC-256 / 关闭（明文 v=0） | |
| 安装界面品牌化（NSIS header/sidebar、WiX banner/dialog） | |

---

## 模块开发状态

> 状态：✅ 已完成 · 🚧 进行中/部分完成（有已知缺口）· ⬜ 待开发（计划）。完整任务清单见 **[TODO.md](TODO.md)**。

### 服务端

| 模块 | 职责 | 状态 | TODO |
| --- | --- | --- | --- |
| core / identity / users | 基础设施、认证、用户资料与 Principal；REST/WS 限流 | ✅ 已完成 | M3-OPS |
| conversations | 会话、成员、群聊、置顶/免打扰、已读游标、列表聚合 | ✅ 已完成（M1-CONV / M3-GROUP 服务端） | M1-CONV / M3-GROUP |
| messages | 消息写入、`seq`、幂等、历史分页、已读、撤回、文件消息、发送者身份快照 | ✅ 已完成（M1-MSG） | M1-MSG |
| realtime | WS 契约与鉴权、`message.send`/`read`、`typing`、连接上限/频率/发送超时与 E2EE 密文信道 | ✅ 已完成（M1-RT / M3-OPS-5） | M1-RT / M3-OPS |
| sync | 增量同步、离线补拉（`/sync/state` + `/sync/after`，分页/游标过期全量重建） | ✅ 已完成（M1-SYNC） | M1-SYNC |
| presence | 在线状态、`presence.update` 广播、在线查询 | ✅ 已完成（多实例 Redis 一致性待测） | M2-PRES |
| bots | Bot CRUD、密钥托管、会话绑定、触发策略、工具调用/待办 | ✅ 已完成（M2-BOT / M4-TOOLS） | M2-BOT |
| admin | root 管理员：全部用户搜索/在线筛选、全体在线、全部 Bot 管理 | ✅ 已完成 | — |
| network | 网络拓扑快照（服务器/主机/连接/字节统计） | ✅ 已完成 | — |
| stickers | 图片元数据与个人表情包 | ✅ 已完成 | — |
| audit | 审计日志：登录/注册、成员变更、撤回（best-effort，仅元数据） | ✅ 已完成（M3-OPS-2） | M3-OPS |
| ai | Provider、上下文、流式运行、取消/重试与运行记录 | ✅ 已完成（M2-AI / M2-RUN；含工具调用循环与群聊总结/待办提取） | M2-AI / M2-RUN |
| usage | token 计量（用户/Bot/会话维度）、月度配额与 `QUOTA_EXCEEDED`、创建前预检 | 🚧 主链路完成（管理端跨用户待做） | M3-USAGE |
| files | 文件密文缓存（内容寻址、配额、分享令牌）+ 会话内文件 | ✅ 独立文件传输 / 🚧 会话内文件主链路（link/进度/重试待补） | M3-FILES / M3-FILES-CHAT |
| notifications | 未读聚合与 `notification.unread` 事件；桌面通知与角标 | 🚧 主链路完成（托盘角标待做） | M3-NOTIFY |
| moderation | 内容安全钩子 | ⬜ 待开发（M4） | M4-MOD |

> **实时传输（B 路线）**：桌面客户端走自定义 TCP（`8001`，帧协议见 [docs/tcp-protocol.md](docs/tcp-protocol.md)；
> 浏览器/兼容路径仍是 `apps/server` 的 `/ws`）；
> **WS 入口收敛（M1-RT-6）**：正式唯一的 WebSocket 入口是 `apps/server` 的 `/ws`；
> `apps/gateway`（Rust WS 网关）改为**实验性原型**：必须显式设置 `ROBOCHAT_GATEWAY_EXPERIMENTAL=1` 才能启动、
> 默认只监听本机、不参与 Release/默认部署，**禁止与正式入口同时对外暴露**。
> 决策见 [docs/adr/0005-ws-entrypoint.md](docs/adr/0005-ws-entrypoint.md)，模块说明见 [apps/gateway/README.md](apps/gateway/README.md)。

### 桌面端与共享包

| 模块 | 说明 | 状态 | TODO |
| --- | --- | --- | --- |
| auth / 登录注册 | 登录、注册、单端登录踢下线、会话失效提示 | ✅ 已完成 | — |
| 聊天界面 | 会话列表、消息流、输入框、发送状态、本地缓存、断线重连 | ✅ 已完成（M1-UI） | M1-UI |
| 群聊客户端 | 建群、成员邀请/移除/角色、群发加密、群资料编辑、成员/群资料事件、被移出/退群退出会话 | ✅ 已完成（M3-GROUP） | M3-GROUP |
| 文件传输 | 拖入/选文件加密上传、地址取回并解密、用量与分享地址管理、会话内文件发送/重试/自下载 | ✅ 独立传输完成；🚧 会话内文件进度/清理待补 | M3-FILES / M3-FILES-CHAT |
| client-core | 连接状态机、串行同步、outbox、缓存抽象、断网恢复协调器 | ✅ 已完成（M1-CC） | — |
| 安全存储 | 敏感数据加密落盘：Tauri 走 Windows DPAPI，Web 走 WebCrypto 仓库；旧版明文自动迁移 | ✅ 已完成（M1-SEC） | M1-SEC |
| crypto | 客户端 E2EE：ML-KEM-1024 / **X25519+ML-KEM-1024 混合 KEM** / **PolarLAC（实验性）**，HKDF + AES-256-GCM 信封 v2；支持关闭 E2EE（v=0 明文） | ✅ 已完成（M1-E2EE；PolarLAC 生产需谨慎） | M1-E2EE |
| Bot 管理 / 会话内 Run UI | Bot 配置页、会话内绑定、提及触发、流式草稿气泡、运行错误与重试 | ✅ 已完成（M2-UI） | M2-UI |
| AI 助手 / AI Run | OpenAI-compatible Provider、Ollama 兜底、上下文裁剪、流式草稿、取消/超时/重试、运行记录 | ✅ M2-AI / M2-RUN 完成（含 Bot 会话绑定与触发） | M2-AI / M2-RUN |
| 用量与配额 | 本月已用/配额/剩余、进度条、按 Bot 明细 | 🚧 主链路完成（管理端跨用户待做） | M3-USAGE |
| 网络拓扑 / 管理中心 | `/network` 服务器-主机-连接视图；root 查看在线用户与全部 Bot | ✅ 已完成 | — |
| 图片消息 / 表情包 | 图片发送与渲染、个人表情包收藏/发送 | ✅ 已完成 | — |
| 设置页 | 加密模式/算法、通知、用量、账号与外观、网络与传输多卡片布局 | ✅ 已完成 | — |
| 设置 / 通知 / 托盘 / 自动更新 | 桌面体验与发布能力 | 🚧 通知与设置完成；托盘角标、自动更新、强制签名待做 | M3-NOTIFY / M3-RELEASE |
| shared / api-client / ws-protocol / ui | 共享常量、REST 客户端（领域方法 + 401 自动刷新）、WS 协议、设计系统骨架 | ✅ 骨架完成 | — |

### 工程与质量

契约扩展、数据库迁移、e2e 测试、可观测性、文档同步等跨模块任务见 [TODO.md](TODO.md)。

---

## 核心设计

1. **模块化单体**：部署简单，模块边界严格（垂直切片 + service/领域事件通信 + CI 边界检查），需要时可按边界拆分。
2. **契约先行**：服务端 Pydantic 模型是唯一事实源，导出 OpenAPI 与 WS JSON Schema，自动生成前端 TypeScript 类型；CI 校验生成物零漂移。
3. **统一主体（Principal）**：会话成员与消息发送者统一为 `user | bot | system`，因此新增 Bot/AI 能力不需要改动消息主链路。
4. **会话内 `seq`**：消息排序、增量同步、已读与幂等全部基于会话内单调序号，简单可靠。
5. **流式回复不落库**：AI token 走临时草稿通道，定稿时一次性入库并分配 `seq`；断流或取消不丢内容。
6. **客户端平台无关内核**：同步与连接逻辑沉入 `packages/client-core`，可单测、可复用到 Web 端；原生能力经平台适配层隔离。

详细设计与取舍见 [docs/architecture.md](docs/architecture.md)。

---

## 技术栈

| 层 | 选型 |
| --- | --- |
| 桌面客户端 | Tauri 2 + React 19 + TypeScript + Vite + Tailwind CSS |
| 客户端工程 | pnpm workspaces（hoisted 链接布局） |
| 服务端 | Python 3.13 + FastAPI + Pydantic v2 + SQLAlchemy 2（async）+ Alembic |
| 数据库 | PostgreSQL 16+（开发体验可用 SQLite） |
| 缓存 / 总线 | Redis 7+（不可用时自动降级） |
| 实时通信 | 桌面端：全站 HTTPS + 自定义 TCP Socket（TLS 1.3 / X25519MLKEM768）；Web/兼容：原生 WebSocket |
| 消息加密 | E2EE：ML-KEM-1024 / X25519+ML-KEM-1024 混合 / PolarLAC-256 + HKDF + AES-256-GCM；可关闭 |
| 契约生成 | openapi-typescript（REST）+ JSON Schema → TypeScript（WS） |
| AI 接入（M2） | OpenAI 兼容协议（DeepSeek/Qwen/OpenAI/vLLM 等），本地 Ollama 兜底 |
| CI | GitHub Actions：服务端 / 前端 / 契约 / Windows 桌面构建 |

选型理由见 [ADR-0001](docs/adr/0001-tech-stack.md)、[ADR-0002](docs/adr/0002-modular-monolith-contract-first.md)、[ADR-0003](docs/adr/0003-desktop-shell-tauri.md)。

---

## 仓库结构

```text
RoboChat/
├── apps/
│   ├── desktop/                 # 桌面客户端（Tauri 2 + React）
│   │   ├── src/                 #   React：app / pages / features / shared
│   │   └── src-tauri/           #   Rust 壳层、Tauri 配置、安装器钩子、图标
│   ├── gateway/                 # 实验性原型（Rust + axum；显式 opt-in，不参与发布）
│   └── server/                  # 服务端（FastAPI，模块化单体）
│       ├── app/                 #   core / api / modules / scripts / main.py
│       ├── alembic/             #   数据库迁移
│       └── tests/               #   unit / integration / architecture
├── packages/                    # 前端共享包（pnpm workspace）
│   ├── shared/                  #   常量、错误模型、纯函数
│   ├── api-client/              #   REST 客户端 + 生成的 OpenAPI 类型
│   ├── ws-protocol/             #   WS 信封校验 + 生成的事件类型
│   ├── client-core/             #   平台无关连接 / 同步 / outbox / 缓存内核
│   └── ui/                      #   无业务设计系统组件
├── contracts/                   # 跨端契约（生成物，提交入库）
├── deploy/                      # Docker Compose、Dockerfile、Caddy 与生产编排
├── docs/                        # 架构 / 协议 / 数据模型 / 构建 / 协作 / ADR
├── scripts/                     # 契约生成、图标、构建、签名、修复脚本
└── .github/workflows/           # CI 与发布流水线
```

模块边界由 `apps/server/tests/architecture/test_module_boundaries.py` 检查：禁止跨模块直接依赖内部实现，禁止基础设施层反向依赖业务模块。

---

## 快速开始

### 环境要求

> 桌面端仅 Windows（Tauri 2 + WebView2）；**服务端支持 Linux / Windows / Docker**，
> Linux 部署见 [docs/BUILD.md](docs/BUILD.md) §3（Docker Compose、systemd 两种方式）；
> **正式生产部署（HTTPS 反代、备份、升级、安全基线）见 [docs/DEPLOY.md](docs/DEPLOY.md)**。

| 工具 | 要求 |
| --- | --- |
| Node.js | ≥ 22（建议 24 LTS） |
| pnpm | 10.x |
| Python | 3.13（uv 管理） |
| Rust | stable（MSVC 工具链，桌面端编译需要） |
| VS C++ 生成工具 + Windows SDK | Tauri Windows 构建必需 |
| WebView2 Runtime | Windows 10/11 通常内置，安装包会自动引导安装 |
| Docker Desktop（可选） | 本地启动 PostgreSQL / Redis |

### 1. 安装依赖

```powershell
corepack enable
uv python install 3.13
pnpm install
uv sync --directory apps/server
```

（Linux/macOS 用同一组命令，`uv sync --directory apps/server` 会自动装 Python 3.13。）

### 2. 启动服务端

**A. SQLite 零依赖模式（最快，无需 Docker）**

```powershell
pnpm dev:server:sqlite
```

```bash
# Linux / macOS
bash scripts/dev-server-sqlite.sh
```

- 服务地址：http://127.0.0.1:8000
- 健康检查：http://127.0.0.1:8000/healthz
- API 文档：http://127.0.0.1:8000/api/v1/docs

**B. PostgreSQL + Redis 模式（接近生产）**

```powershell
pnpm dev:infra                 # 先启动 Docker Desktop
Copy-Item apps/server/.env.example apps/server/.env
pnpm db:migrate
pnpm dev:server
```

Linux 下把 `Copy-Item` 换成 `cp apps/server/.env.example apps/server/.env` 即可。

### 3. 启动桌面端

```powershell
pnpm dev:desktop               # Tauri 开发窗口（首次会编译 Rust）
# 或仅前端（浏览器）：pnpm --filter @robochat/desktop dev
```

### 4. 配置 AI API

桌面端登录后进入 **AI 助手**，输入服务商提供的 API Key（如 `sk-...`）和可选模型名即可使用。
SK 只保存在本机安全存储中，每次请求通过 `X-AI-API-Key` 请求头发送给本机 RoboChat 服务端；
RoboChat 服务端不保存 SK，也不会把它写入日志或数据库。

服务端默认为 OpenAI，可通过环境变量接入 DeepSeek、Qwen、vLLM 等 OpenAI-compatible 服务：

```dotenv
AI_API_BASE_URL=https://api.openai.com/v1
AI_DEFAULT_MODEL=gpt-4o-mini
AI_REQUEST_TIMEOUT_SECONDS=60
```

例如 DeepSeek 可设置为 `AI_API_BASE_URL=https://api.deepseek.com/v1` 和
`AI_DEFAULT_MODEL=deepseek-chat`。生产环境必须通过 HTTPS 暴露 RoboChat 服务端，避免 SK 在客户端到服务端之间明文传输。

Bot 运行使用**服务端侧凭证**，与会话内用户 SK 分离：

```dotenv
AI_PROVIDER_API_KEY=sk-...        # Bot 调用 Provider 的凭证（不下发客户端）
BOT_MASTER_KEY=<base64 32 字节>    # Bot E2EE 私钥的主密钥
AI_BOT_INTERNAL_TOKEN=<随机串>     # 仅服务间调用 POST /ai/bots/runs；留空即关闭该入口
```

详细说明见 [docs/AI.md](docs/AI.md)。

### 5. 构建安装包

```powershell
# 未签名安装包
pnpm build:desktop
# 已签名安装包（先 pnpm sign:dev-cert 生成本地开发证书）
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -Sign -CertThumbprint <SHA1指纹>
```

产物位于 `apps/desktop/src-tauri/target/release/bundle/`（NSIS `*.exe` / MSI `*.msi`）。
安装器已内置前置处理：WebView2 缺失时自动安装、安装/卸载前关闭运行中的旧实例、当前用户安装（免管理员）、中文界面。
> 客户端默认连接本机服务端 `http://127.0.0.1:8000`；要连接远程服务器，构建时设置
> `VITE_API_BASE_URL`（详见 [docs/BUILD.md](docs/BUILD.md) §2.4）。

完整构建、签名与发布说明见 [docs/BUILD.md](docs/BUILD.md)。

### 6. 质量检查

```powershell
pnpm verify                    # lint + typecheck + test + 契约零漂移
node scripts/smoke.mjs         # 服务端启动后的端到端冒烟（注册/登录/WS/登出）
```

---

## 契约与代码生成

```
服务端 Pydantic 模型（唯一事实源）
  ├─ scripts/export_contracts.py → contracts/openapi.json
  │                                  → packages/api-client/src/generated/schema.ts
  └───────────────────────────────→ contracts/ws-events.v1.json
                                     → packages/ws-protocol/src/generated.ts
```

协议变更流程：修改服务端 `schemas.py` → `pnpm contracts` → 一并提交生成物。CI 的 `contracts` job 会重新生成并逐字节比对，漂移即失败。详见 [docs/collaboration.md](docs/collaboration.md)。

---

## 文档

| 文档 | 内容 |
| --- | --- |
| [架构设计](docs/architecture.md) | 总体架构、技术选型、模块边界、消息链路、扩展点、部署演进、当前实现状态 |
| [实时通信协议](docs/protocol.md) | REST/WS 协议、事件信封、`seq` 与幂等、流式回复、离线同步、错误码 |
| [数据模型](docs/data-model.md) | ER 模型、表结构、序号不变量、迁移规范、数据量预案 |
| [构建与发布](docs/BUILD.md) | 环境要求、本地构建、代码签名、安装前置、CI 发布、故障排查 |
| [协作规范](docs/collaboration.md) | 角色与目录所有权、分支/PR/CI、契约变更流程、里程碑与任务拆分 |
| **[开发任务清单（TODO）](TODO.md)** | **按模块/里程碑拆分的待办任务、任务编号、验收标准与认领方式** |
| [架构决策记录](docs/adr/) | 技术栈、模块化单体、桌面壳、包管理链接策略 |

---

## 路线图

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| M0 | 工程底座、认证链路、数据模型、契约流水线、桌面骨架、安装与签名、CI | ✅ 已完成 |
| M1 | 单聊会话、消息收发（WS）、`seq`/幂等、离线补拉、已读、桌面聊天界面 | ✅ 已完成（服务端 + 桌面 + E2E，[TODO.md](TODO.md)） |
| M2 | Bot 管理与会话绑定、OpenAI 兼容 Provider、流式回复、运行记录、在线状态 | ✅ 已完成（AI/RUN + presence + Bot 管理/绑定/UI） |
| M3 | 群聊、附件、通知、限流、审计、自动更新 | 🚧 群聊/文件/通知/usage/限流/审计完成；自动更新、托盘与发布加固待做 |
| M4 | RAG 知识库、工具调用/MCP、多 Bot 编排、Web/移动端复用 | ⬜ 待开发（长期） |

---

## 参与贡献

- 待认领任务见 [TODO.md](TODO.md)（任务编号可直接用于 Issue / PR）；
- 提交规范、分支策略、PR 与 CI 门禁见 [docs/collaboration.md](docs/collaboration.md)；
- 架构相关决策请先提出 Issue 或补充 ADR；
- 契约、数据库迁移属于高冲突区，修改前请先阅读协作规范。

---

## 许可证

本项目采用 **[MIT License](LICENSE)**。你可以自由使用、修改、分发本项目，
包括商业用途，只需保留版权声明与许可证文本。

第三方依赖与算法实现仍遵循其各自许可证（例如 PQCP/openHiTLS 的 Mulan PSL v2，
详见 `packages/crypto/wasm/README.md` 与相应依赖的 LICENSE）。


