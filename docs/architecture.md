# 总体架构与项目结构

> 文档版本：v1.1.5（2026-12-07） · 适用：RoboChat 首版（桌面客户端 + Python FastAPI 服务端）
> 关联文档：[实时通信协议](./protocol.md) · [数据模型](./data-model.md) · [协作规范与里程碑](./collaboration.md) · [ADR](./adr/)
>
> 实现现状与规划差异见 [§16 当前实现状态](#16-当前实现状态)。

---

## 1. 目标与首版边界

### 1.1 产品定位

RoboChat 是一个**桌面端聊天应用**：同一套会话/消息模型既承载「人 ↔ 人」的 IM 会话，也承载「人 ↔ Bot/AI」的对话。

关键设计判断：**Bot 不是外挂功能，而是会话中的一种成员主体（Principal）**。这样 IM 与 AI 共享消息主链路（存储、序号、投递、同步、已读、通知），只在「谁产生回复、回复如何流式产生」上分叉。后续增加群聊、多 Bot 协作、Bot 主动消息都不需要第二套消息体系。

### 1.2 首版范围（M1–M2 交付）

| 领域 | 首版能力 |
| --- | --- |
| 账号 | 注册 / 登录 / 刷新令牌 / 登出；单端登录（多端登录仅预留） |
| 会话 | 单聊、Bot 会话；会话列表、置顶、未读数、会话内成员展示 |
| 消息 | 文本收发、本地缓存、离线增量补拉、发送状态（发送中/失败重试） |
| 实时 | 桌面端自定义 TCP 长连接（长度前缀帧 + zlib），浏览器 WebSocket；心跳、断线重连、重连后增量同步 |
| Bot/AI | Bot 管理（名称/头像/模型/System Prompt/采样参数）、会话内触发、**流式回复**、AI 运行记录与错误提示 |
| 桌面端 | 可安装的 Tauri 包（Windows 优先）、系统通知、托盘、基础设置 |
| 工程底座 | Monorepo、契约生成与漂移校验、CI、Docker Compose 开发环境、Alembic 迁移、测试骨架 |

### 1.3 首版明确不做（防止范围失控）

群聊、好友关系、富媒体（图片/文件/语音）、E2EE、音视频、动态/朋友圈、支付、多租户 SaaS、移动端、Web 端正式发布。

上述能力在 §10「扩展点」中都有明确的接入位置，但**不提前实现**。

---

## 2. 架构原则

| # | 原则 | 落地方式 |
| --- | --- | --- |
| 1 | **模块化单体优先** | 单仓库、单服务进程、模块边界严格（见 §6.4）；只有在部署层面被证明确实需要时才拆服务 |
| 2 | **契约先行** | 服务端 Pydantic 模型为唯一事实源 → 导出 OpenAPI / WS JSON Schema → 生成前端类型；CI 校验漂移 |
| 3 | **依赖单向** | 边缘层（api/realtime/worker）→ 业务模块 → core；跨模块只能调 `service` 或订阅公开领域事件，禁止触碰他模块 ORM/Repository |
| 4 | **统一主体抽象** | `Principal = user \| bot \| system`；会话成员、消息发送者、权限检查都用同一套主体模型 |
| 5 | **事件驱动解耦** | 消息落库后发布领域事件；Bot 触发、AI 运行、通知、审计、内容安全都作为订阅者，不侵入消息主链路 |
| 6 | **客户端平台无关内核** | 业务逻辑沉到 `packages/client-core`（可单测、可复用到 Web）；外壳能力统一经 `shared/platform` 适配层 |
| 7 | **扩展点接口化** | Provider / Tool / Trigger / Storage / Transport / Notification 全部先定义接口，首版只给最小实现 |
| 8 | **可演进部署** | 单机单进程 → 多 worker + Redis 广播 → 按边界拆服务；每一级都有明确触发条件（§11） |

---

## 3. 技术选型

| 关注点 | 选型 | 关键理由 |
| --- | --- | --- |
| 桌面壳 | **Tauri 2.x** | 体积/内存远小于 Electron；Rust 侧可承载本地库、密钥、系统能力；Windows 下 MSVC + WebView2 即可编译。Electron 作为备选，由 `shared/platform` 适配层隔离切换成本（见 [ADR-0003](./adr/0003-desktop-shell-tauri.md)） |
| 前端 | React 19 + TypeScript + Vite | 生态成熟、类型安全、构建快；团队协作友好 |
| 前端工程 | pnpm workspaces（10.x） | 与 Node 24 匹配、workspace 协议好、安装快 |
| 样式/组件 | Tailwind CSS + headless primitives + 自建 `packages/ui` | 无运行时样式冲突，组件可跨端复用 |
| 列表渲染 | TanStack Virtual | 聊天消息虚拟滚动（长会话性能关键） |
| 客户端数据 | TanStack Query（服务端状态）+ Zustand（UI/实时状态） | Query 负责请求缓存/重试，Zustand 承担高频流式增量，避免互相抖动 |
| 客户端本地库 | SQLite（`tauri-plugin-sql`）/ Web 端 IndexedDB 兜底 | 离线优先：首屏先读本地，再与服务端对齐 |
| 服务端 | Python 3.13 + FastAPI + Pydantic v2 | 异步友好、类型驱动、OpenAPI 自动生成、AI 生态最顺 |
| ORM/迁移 | SQLAlchemy 2.0（async）+ asyncpg + Alembic | 异步、成熟；迁移可纳入 CI |
| 数据库 | PostgreSQL 16+ | JSONB 存消息内容、行锁分配会话序号、事务可靠 |
| 缓存/总线 | Redis 7+ | 在线状态、Pub/Sub 跨实例投递、限流、幂等缓存、流式状态 |
| 实时通道 | 桌面端自定义 TCP 帧协议（[tcp-protocol.md](tcp-protocol.md)），浏览器 WebSocket；共用事件信封（v1） | 传输可控、可测试；协议与业务解耦，REST 与实时分工清晰 |
| 任务队列 | 先 `TaskQueue` 接口 + 进程内实现；扩容换 ARQ/Taskiq | 首版不引入额外中间件；接口化保证后续无痛替换 |
| 对象存储 | `StorageProvider` 接口：本地磁盘（dev）/ S3 兼容（prod） | 附件能力放 M3，但接口先定 |
| LLM 接入 | Provider 适配器：OpenAI 兼容（DeepSeek/Qwen/OpenAI/vLLM）、Anthropic、Ollama | 一套接口覆盖云端与本地模型，配置驱动 |
| 日志/可观测 | structlog（JSON）+ request_id/trace_id；OpenTelemetry/Sentry 可选接入 | 便于定位长连接与 AI 链路问题 |
| 测试 | pytest + pytest-asyncio + httpx；前端 vitest + Testing Library；链路测试 Playwright（后续） | 与选型栈匹配 |
| 质量门禁 | ruff + mypy / eslint + tsc + prettier + pre-commit | 门禁进 CI，避免“本地能跑” |
| CI/CD | GitHub Actions（server / web / contracts 三组 job）；Tauri 打包矩阵 | 契约漂移检查是 CI 必备项 |
| 打包分发 | Tauri bundler（MSI/NSIS）+ `tauri-plugin-updater` | 桌面更新通道可自建静态文件服务器 |
| 开发环境 | Docker Compose（Postgres/Redis/MinIO）+ uv + pnpm | 一条命令拉起依赖，环境可复制 |

> 版本策略：Python 由 `uv` 固定到 3.13；Node/Rust/依赖均用 lockfile 锁死，保证 CI 与本地一致。

---

## 4. 系统全景

```mermaid
flowchart LR
  subgraph Desktop["桌面客户端 (Tauri 2)"]
    UI["React 功能界面<br/>pages / features / entities"]
    CORE["client-core<br/>同步引擎 / WS 状态机 / 消息模型"]
    PLAT["platform 适配层<br/>通知/托盘/本地库/密钥"]
    UI --> CORE
    CORE --> PLAT
  end

  subgraph Server["服务端 (FastAPI 模块化单体)"]
    API["REST /api/v1"]
    WSG["WS Gateway /ws"]
    MODS["业务模块<br/>identity / conversations / messages ..."]
    EB["领域事件总线"]
    Q["TaskQueue"]
    WORKER["Bot Worker<br/>(进程内 → 独立进程)"]
    API --> MODS
    WSG --> MODS
    MODS --> EB
    EB --> Q
    Q --> WORKER
  end

  CORE -- "HTTPS REST" --> API
  CORE -- "WebSocket" --> WSG
  MODS --> PG[("PostgreSQL")]
  MODS --> RD[("Redis")]
  WSG <--> RD
  WORKER --> PROV["LLM Provider<br/>OpenAI 兼容 / Anthropic / Ollama"]
  WORKER --> RD
```

---

## 5. 仓库结构（Monorepo）

选 Monorepo 的理由：契约与两端实现需要**原子变更**（改协议 + 改服务端 + 改客户端同一个 PR）；共享 TS 包需要 workspace；单人/多人开发都不增加额外运维成本。

```text
RoboChat/
├── apps/
│   ├── desktop/                       # ① 桌面客户端（Tauri 2 + React + TS）
│   │   ├── src/                       #    WebView 渲染进程（业务 UI，见 §7）
│   │   ├── src-tauri/                 #    Rust 壳层：窗口/托盘/通知/更新/本地能力
│   │   │   ├── src/
│   │   │   ├── capabilities/          #    Tauri 2 权限声明（最小授权）
│   │   │   ├── icons/
│   │   │   ├── Cargo.toml
│   │   │   └── tauri.conf.json
│   │   ├── public/
│   │   ├── index.html
│   │   ├── vite.config.ts
│   │   ├── package.json
│   │   └── tsconfig.json
│   ├── gateway/                        # ⑤ 实验性原型（Rust + axum；显式 opt-in，不参与发布）
│   └── server/                        # ② 服务端（Python，模块化单体，见 §6）
│       ├── app/
│       ├── tests/
│       ├── alembic/                   #    versions/ 迁移脚本
│       ├── scripts/                   #    契约导出等本地脚本
│       ├── pyproject.toml
│       ├── uv.lock
│       ├── .env.example
│       └── Dockerfile
├── packages/                          # ③ 前端共享 TS 包（pnpm workspace）
│   ├── ui/                            #    无业务设计系统（Button 等）
│   ├── client-core/                   #    平台无关连接 / 同步 / outbox / 缓存内核
│   ├── crypto/                        #    客户端 E2EE（ML-KEM / PolarLAC 可插拔 + AES-GCM 信封）
│   ├── api-client/                    #    REST 客户端封装 + ⚙️ OpenAPI 生成类型
│   ├── ws-protocol/                   #    信封运行时校验 + ⚙️ WS 事件类型（生成）
│   └── shared/                        #    纯函数、常量、错误码映射
├── contracts/                         # ④ 跨语言契约（可审阅的生成产物，提交到仓库）
│   ├── openapi.json                   #    ⚙️ 由服务端 Pydantic 导出
│   └── ws-events.v1.json              #    ⚙️ 由服务端 Pydantic 导出
├── deploy/
│   ├── compose.dev.yml                #    Postgres + Redis（开发依赖，M3 加 MinIO）
│   ├── compose.prod.yml               #    规划：server + worker + PG + Redis + 反代
│   ├── Caddyfile                      #    规划：生产 TLS/反代（或 nginx/）
│   └── Dockerfile.server              #    规划：服务端镜像
├── scripts/
│   ├── gen_contracts.mjs              #    契约生成（导出 + 前端类型）
│   └── gen_icons.py                   #    Tauri 图标生成
├── docs/                              #    本目录（架构/协议/数据/协作/ADR）
├── .github/workflows/ci.yml           #    server · web · contracts · desktop job
├── pnpm-workspace.yaml
├── .npmrc                             #    pnpm hoisted 链接策略（ADR-0004）
├── package.json                       #    根脚本（dev/build/test/lint/contracts）
├── .editorconfig
├── .gitignore
└── README.md
```

> ⚙️ 标记为**生成物，禁止手改**；CI 重新生成并逐字节比对，保证契约与两端实现不漂移。

**目录职责边界表**

| 目录 | 职责 | 允许依赖 | 禁止事项 |
| --- | --- | --- | --- |
| `apps/desktop` | 桌面端 UI 与应用装配 | `packages/*` | 把业务逻辑写进页面；直接裸调 Tauri API（必须经 `shared/platform`） |
| `apps/server` | HTTP/WS 服务与业务实现 | 自身模块 + Python 生态 | 模块间直连 ORM；循环依赖 |
| `apps/gateway` | 实验性原型（Rust，显式 opt-in，不发布） | `apps/server` 的 REST API | 直接访问数据库；复制业务逻辑 |
| `packages/client-core` | 平台无关聊天核心逻辑 | `shared`、`ws-protocol` | 依赖 React/DOM/Tauri |
| `packages/crypto` | 客户端 E2EE 信封/密钥/算法适配 | `@noble/post-quantum`、WebCrypto | 在 UI 层直接拼装密文 |
| `packages/ui` | 通用设计系统 | React、样式工具 | 依赖业务模型与网络层 |
| `contracts` | 跨端契约 | — | 手改生成文件 |
| `deploy` | 部署与本地基础设施 | — | 混入业务源码 |

---

## 6. 服务端结构（模块化单体）

### 6.1 目录树

```text
apps/server/app/
├── main.py                     # create_app()：中间件、路由挂载、lifespan（DB/Redis/事件总线初始化）
├── models.py                   # ORM 模型聚合：迁移与测试的唯一登记处
├── core/                       # 基础设施与横切关注点（不依赖任何业务模块）
│   ├── config.py               #   pydantic-settings：环境变量、密钥、开关
│   ├── logging.py              #   structlog、request_id / trace_id
│   ├── security.py             #   Argon2id 哈希、JWT、刷新令牌
│   ├── db.py                   #   async engine / session / Base / UTCDateTime / JSONB 跨方言
│   ├── redis.py                #   连接池；不可用时降级（不阻塞启动）
│   ├── events.py               #   领域事件总线（进程内；后续 Redis 跨实例）
│   ├── errors.py               #   AppError、统一错误码、异常处理器
│   ├── tasking.py              #   TaskQueue 接口 + InlineTaskQueue
│   ├── storage.py              #   StorageProvider 接口 + LocalDiskStorage
│   └── principals.py           #   Principal 抽象与 provider 注册表（见 §6.6）
├── api/
│   ├── router.py               #   /api/v1 聚合各模块 router
│   ├── health.py               #   /healthz、/healthz/ready
│   ├── deps.py                 #   鉴权依赖（解析 Bearer token → AuthContext）
│   └── ws.py                   #   /ws 升级入口：交给 realtime.gateway
├── modules/                    # 业务模块（垂直切片，见 §6.3）
│   ├── identity/               #   注册登录、令牌、登录会话
│   ├── users/                  #   用户资料 + Principal provider
│   ├── conversations/          #   会话、成员、角色、置顶/免打扰
│   ├── messages/               #   消息写入、序号、幂等、编辑/撤回、已读
│   ├── realtime/               #   WS/TCP 契约、连接管理、鉴权网关、投递
│   ├── sync/                   #   增量同步与离线补拉
│   ├── presence/               #   在线/输入中
│   ├── files/                  #   附件、密文缓存与分享（M3）
│   ├── stickers/               #   图片元数据与个人表情包
│   ├── bots/                   #   Bot 定义、会话绑定、触发策略
│   ├── extensions/             #   Bot 扩展目录装载、MCP 客户端
│   ├── ai/                     #   Provider 适配、上下文、流式运行、工具调用
│   │   ├── providers/          #     openai_compatible.py / anthropic.py / ollama.py
│   │   ├── context.py          #     上下文构建（历史窗口 + 摘要 + 后续知识库）
│   │   ├── runner.py           #     流式编排、取消、超时、partial 定稿
│   │   └── tools.py            #     工具注册表（内置工具；MCP 经 extensions 适配）
│   ├── todos/                  #   会话待办（Bot 工具读写）
│   ├── usage/                  #   token 计量与配额（M3）
│   ├── notifications/          #   系统通知/未读聚合（M3）
│   ├── network/                #   网络拓扑快照与连接遥测
│   ├── audit/                  #   审计日志（best-effort，仅元数据）
│   └── admin/                  #   root 管理接口（用户/在线/Bot）
├── workers/
│   ├── bot_runner.py           #   Bot/AI 任务消费入口（M2 进程内，M3 独立进程）
│   └── maintenance.py          #   清理过期令牌/软删数据/统计
├── scripts/
│   └── export_contracts.py     #   契约导出（OpenAPI + WS Schema）
├── alembic/                    #    env.py + versions/
└── tests/
    ├── unit/                   #   纯逻辑 / 协议 / 契约导出
    ├── integration/            #   真实 HTTP 栈 + SQLite（认证链路）
    ├── e2e/                    #   HTTP/WS 全链路（M1 增加）
    └── architecture/           #   模块边界测试（禁止跨模块直连内部实现）
```

### 6.2 模块清单与里程碑

| 模块 | 职责 | 对外接口 | 主要依赖 | 里程碑/状态 |
| --- | --- | --- | --- | --- |
| `core`（含 principals 注册表） | 配置/DB/Redis/事件/错误/安全/队列/存储/主体注册表 | 基础设施 API | — | ✅ M0 |
| `identity` | 注册登录、刷新令牌、登出、登录会话 | REST + JWT | users | ✅ M0 |
| `users` | 用户资料、Principal provider | service + REST | core | ✅ M0（搜索/头像上传 M1+） |
| `conversations` | 会话、成员、角色、置顶/免打扰 | service + REST | core/principals | ✅ M1（M3 补群聊） |
| `messages` | 消息写入、序号、幂等、编辑/撤回、已读 | service + REST | conversations | ✅ M1 |
| `realtime` | WS 事件契约、连接注册、鉴权网关、投递 | gateway | conversations, presence | ✅ M1（唯一正式 WS 入口） |
| `sync` | 增量同步游标、离线补拉 | REST | messages, conversations | ✅ M1（服务端） |
| `presence` | 在线状态、输入中 | 事件 + 查询 | core | ✅ M2 |
| `bots` | Bot CRUD、会话绑定、触发策略、指令 | service + REST | conversations | ✅ M2 |
| `ai` | Provider 适配、上下文、流式运行、工具 | service + events | bots, messages, usage | ✅ M2 |
| `extensions` | Bot 本地扩展装载（Plugins / Skills / MCP）、MCP 客户端 | REST + loader / MCP client | ai, bots | ✅ M4-TOOLS |
| `todos` | 会话待办（Bot 工具读写） | service | conversations | ✅ M4-SUMMARY（服务端） |
| `usage` | token/配额计量 | service | core | 🚧 M3（管理端跨用户待做） |
| `files` | 文件密文缓存（单缓存去重）、分享令牌、配额 | REST | users | ✅ M3 / v1.1.5 |
| `notifications` | 系统通知、未读聚合 | events + REST | conversations | 🚧 M3（托盘角标待做） |
| `network` | 网络拓扑快照、RTT/吞吐遥测 | REST `/network/overview` | realtime | ✅ M4-VIZ |
| `audit` | 审计日志（best-effort，仅元数据） | events + service | core | ✅ M3-OPS-2 |
| `admin` | root 管理接口（用户/在线/Bot） | REST | users, presence, bots | ✅ |
| `stickers` | 个人表情包 | REST | files | ✅ |
| `moderation` | 内容安全钩子 | event hook | messages | ⬜ M4 |

> 模块状态以本表与 [§16.2](#162-待实现) 为准。

### 6.3 模块内部标准文件

每个模块保持同一套骨架，任何人打开任意模块都能立刻定位代码：

```text
modules/<name>/
├── __init__.py      # 唯一公开出口：导出 service、领域事件 schema、router
├── models.py        # SQLAlchemy ORM（仅本模块可 import）
├── repository.py    # 数据访问（仅本模块可 import）
├── schemas.py       # Pydantic 输入/输出 + 领域事件 payload（参与契约导出）
├── service.py       # 用例编排、事务边界、权限校验（跨模块唯一入口）
├── router.py        # HTTP 路由（薄，只做参数校验与调用 service）
├── events.py        # 订阅/发布领域事件的处理函数
└── tests/           # 模块级测试（可选，复杂模块使用）
```

### 6.4 依赖规则与强制手段

允许的依赖方向：

```mermaid
flowchart TD
  EDGE["边缘层 api/ · workers/ · cli"] --> MODULES["业务模块 modules/"]
  MODULES --> CORE["基础设施 core/"]
  MODULES --> PKG["第三方库"]
  CORE --> PKG
  MODULES -. "禁止" .-> MODELS["他模块 models.py / repository.py"]
  MODULES -. "禁止" .-> EDGE
```

强制手段（进 CI，不靠自觉）：

1. **import-linter**：分层契约（edge → modules → core）、禁止反向依赖；`core` 不得 import `modules`。
2. **自定义架构测试** `tests/architecture/test_module_boundaries.py`：扫描 `modules/*` 的 import，断言跨模块只允许 `modules.<x>.__init__` 暴露的名字，且不含 `repository` / `models`。
3. **CODEOWNERS + PR 模板**：跨模块改动需要在 PR 描述里说明依赖方向与契约影响。
4. ESLint `boundaries` 插件同理约束前端分层（§7.2）。

### 6.5 模块间通信：何时用 service，何时用事件

| 场景 | 方式 | 例子 |
| --- | --- | --- |
| 需要**同步结果**才能继续（校验、查询、写前置条件） | 调对方 `service`（`__init__` 导出的接口） | 发消息前校验会话成员；建会话时解析 Bot 主体信息 |
| 只是**告知已发生的事**，且允许异步/最终一致 | 发布领域事件，订阅方各自处理 | 消息落库后 → Bot 触发、未读聚合、审计、内容安全、通知 |
| 需要**可靠异步执行**且可能耗时 | 发布事件 → `TaskQueue` 投递 → worker 消费 | AI 回复生成、知识库索引 |

禁止：为省事在模块内直接 import 他模块的 `models`/`repository`；以循环依赖方式互相调用。

### 6.6 Principal 统一抽象（IM 与 Bot 共存的基石）

```python
# core/principals.py（示意）
PrincipalType = Literal["user", "bot", "system"]

@dataclass(frozen=True)
class PrincipalInfo:
    type: PrincipalType
    id: UUID
    display_name: str
    avatar_url: str | None
    # ...未来：workspace、外部集成账号

class PrincipalProvider(Protocol):
    type: PrincipalType
    async def resolve(self, ids: list[UUID]) -> dict[UUID, PrincipalInfo]: ...
    async def exists(self, id: UUID) -> bool: ...
```

- `users` 模块启动时注册 `"user"` provider，`bots` 模块注册 `"bot"`；
- `conversations` / `messages` 只依赖 `principals.resolve()`，**不 import 任何业务模块**，从而避免 `conversations ↔ bots` 循环依赖；
- 未来新增 `agent`、`integration`、`system` 主体无需改会话/消息模块。

### 6.7 API 约定

| 约定 | 规则 |
| --- | --- |
| 版本 | REST 前缀 `/api/v1`；WS 信封带 `v` 字段；破坏性变更走 `/v2` 或双版本过渡期 |
| 响应 | 成功直接返回资源对象；列表返回 `{items, next_cursor}`；错误返回 `{code, message, detail?}` |
| 错误码 | 全局错误码表（定义在 `core/errors.py`），前后端共用同一份（生成到 `packages/shared`） |
| 鉴权 | `Authorization: Bearer <access_token>`；access 短时（15m），refresh 长时（30d）轮换 |
| 幂等 | 写消息用客户端生成的 `client_msg_id`；其余写操作在需要时用 `Idempotency-Key` 头 |
| 分页 | 统一游标分页 `after_seq` / `next_cursor`，禁止 offset 翻页（消息场景语义错误） |
| 时间 | 服务端返回 UTC ISO-8601；客户端本地化展示；业务排序以服务端时间为准 |

---

## 7. 桌面客户端结构

### 7.1 目录树

```text
apps/desktop/src/
├── main.tsx                    # 挂载入口
├── app/                        # 应用装配层
│   ├── App.tsx                 #   路由 + 全局布局
│   ├── providers.tsx           #   QueryClient / Theme / I18n / Toaster
│   ├── router.tsx              #   路由表（懒加载页面）
│   ├── bootstrap.ts            #   启动序列：本地库 → 恢复会话 → 建连 → 增量同步
│   └── guards.tsx              #   登录态/启动态守卫
├── pages/                      # 路由页面（薄：布局 + 组合 features）
│   ├── login/
│   ├── chat/
│   ├── bots/
│   └── settings/
├── features/                   # 业务能力垂直切片（互相不 import）
│   ├── auth/                   #   登录/注册/令牌刷新
│   ├── conversation-list/      #   会话列表、未读、排序
│   ├── message-thread/         #   消息列表、虚拟滚动、流式增量渲染、已读上报
│   ├── composer/               #   输入框、快捷指令、@ 提及
│   ├── bot-config/             #   Bot 创建/编辑、模型与 Prompt 配置
│   ├── presence/               #   在线状态、输入中
│   └── notifications/          #   桌面通知、免打扰
├── entities/                   # 领域实体展示与基础模型（跨 feature 复用）
│   ├── message/  conversation/  user/  bot/
├── shared/
│   ├── api/                    #   生成客户端封装、鉴权注入、错误归一化
│   ├── ws/                     #   连接生命周期（重连/心跳/事件分发），薄封装 client-core
│   ├── store/                  #   Zustand slices（UI 状态、当前会话、草稿）
│   ├── platform/               #   平台适配层（见 §7.4）
│   ├── ui/                     #   业务无关小组件（复杂通用组件放 packages/ui）
│   ├── hooks/  lib/  styles/
└── styles/
```

### 7.2 分层与依赖方向

```mermaid
flowchart LR
  P["pages"] --> F["features"] --> E["entities"] --> S["shared"] --> PKG["packages/*"]
```

- **禁止** `features` 之间互相 import（通过 `entities`、`shared` 或页面组合协作；共享逻辑往下沉）；
- **禁止** `shared` / `entities` 反向依赖 `features` / `pages`；
- **禁止** 页面里写业务逻辑与网络请求；
- 以上由 ESLint `boundaries` 插件在 CI 强制。

### 7.3 数据与状态分层

| 数据 | 归属 | 说明 |
| --- | --- | --- |
| 服务器状态（会话列表、成员、Bot 配置） | TanStack Query | 请求缓存、重试、加载态统一 |
| 消息历史 | `client-core` 内存模型 + 本地库 | 以 seq 排序的规范化存储，Query 只做首屏桥接 |
| 实时增量（流式 delta、typing、在线态） | Zustand 临时 store | 高频写入不进 Query 缓存，避免全量重渲染 |
| 本地持久化 | 本地库（SQLite / IndexedDB） | 离线可读；启动先渲染本地再对齐服务端 |
| UI 状态（选中会话、草稿、面板开合） | Zustand | 不持久化或仅持久化少量偏好 |
| 表单 | react-hook-form + zod | 与服务端 schema 对齐 |

### 7.4 平台适配层（`shared/platform`）

所有原生能力收敛为接口，桌面壳只是实现之一：

```ts
// shared/platform/types.ts（示意）
export interface PlatformAdapter {
  notify(payload: { title: string; body: string; silent?: boolean }): Promise<void>;
  setBadge(count: number): Promise<void>;
  secureStorage: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void> };
  localDb: { open(path: string): Promise<LocalDb>; migrate(): Promise<void> };
  openExternal(url: string): Promise<void>;
  getAppInfo(): Promise<{ version: string; platform: string }>;
  checkForUpdate(): Promise<UpdateInfo | null>;
}
```

- `platform/tauri.ts` 为当前实现；将来接 Web 或 Electron 只新增实现；
- 业务代码只 import 接口，**禁止**直接 `import { invoke } from '@tauri-apps/api'`（ESLint 规则限制）。

### 7.5 `packages/*` 划分

| 包 | 内容 | 依赖 | 备注 |
| --- | --- | --- | --- |
| `ui` | 设计系统组件 | React + 样式 | 不放业务 |
| `shared` | 纯函数、常量、错误码、类型工具 | 无 | 可被任何包依赖 |
| `ws-protocol` | ⚙️ WS 事件类型 + zod 校验器 | `shared` | 由 contracts 生成 |
| `api-client` | ⚙️ API 类型 + fetch 封装 | `shared` | 由 OpenAPI 生成 |
| `client-core` | 连接状态机、同步引擎、outbox、缓存抽象、恢复协调器 | `shared`、`ws-protocol` | 框架无关、可单测；未来 Web 端复用 |

---

## 8. 契约与代码生成（Contract-First）

```mermaid
flowchart LR
  PY["服务端 Pydantic 模型<br/>schemas.py"] -->|export_contracts.py| OA["contracts/openapi.json"]
  PY -->|export_contracts.py| WSS["contracts/ws-events.v1.json"]
  OA -->|openapi-typescript| AC["packages/api-client"]
  WSS -->|json-schema-to-zod/ts| WP["packages/ws-protocol"]
  AC --> DESK["apps/desktop"]
  WP --> DESK
  DESK --> CC["packages/client-core"]
```

规则：

1. **唯一事实源在服务端** Python 模型；前端类型全部生成，禁止手写与后端重复的 DTO。
2. 生成物提交到仓库（便于 PR 审阅契约变更），CI 重新生成并比对，漂移即失败。
3. 契约变更 = 显式事件：PR 模板要求勾选「是否破坏兼容」，改动需评审；只做**加法**（新增可选字段/事件），删除字段需双版本过渡。
4. WS 事件 JSON Schema 同时用于前端**运行时校验**，防止服务端旧版本/异常数据炸 UI。

---

## 9. 核心链路：一条消息的旅程

```mermaid
sequenceDiagram
  autonumber
  participant C as 桌面客户端
  participant WS as WS Gateway
  participant M as messages 模块
  participant DB as PostgreSQL
  participant EB as 事件总线
  participant R as realtime
  participant W as Bot Worker
  participant LLM as LLM Provider

  C->>WS: message.send (client_msg_id, conversation_id, content)
  WS->>M: 鉴权 + 成员校验 + 幂等检查
  M->>DB: 事务：conversations.last_seq+1 → 插入 messages(seq)
  DB-->>M: message_id, seq
  M-->>C: message.ack (client_msg_id → message_id, seq)
  M->>EB: MessageCreated(message)
  EB->>R: 投递订阅（成员在线者）
  R-->>C: message.created（含发送者自身，用于多端对齐）
  EB->>W: Bot 触发判定（会话内存在可响应 Bot 成员）
  W->>LLM: 构建上下文 + 流式请求
  LLM-->>W: token 增量
  W->>R: message.delta (run_id, chunk)
  R-->>C: 流式渲染草稿气泡
  W->>M: 定稿：插入 Bot 正式消息（分配 seq）
  M->>EB: MessageCreated(bot 消息)
  EB->>R: 投递
  R-->>C: message.completed / message.created（替换草稿）
```

要点：**流式增量不落库、不占 seq**；定稿时一次性入库分配 seq。这样既保证 seq 严格单调，又允许流式随时中断（中断时把 partial 定稿为 `interrupted` 状态，用户内容不丢失）。细节见 [protocol.md](./protocol.md)。

---

## 10. 扩展点设计（新增功能时改哪里）

| 扩展点 | 接口/位置 | 典型需求 | 新增时需改动 |
| --- | --- | --- | --- |
| LLM Provider | `ai/providers/*` + 配置 | 接新模型厂商 | 新增一个 adapter + 配置项，不动主链路 |
| Tool / 函数调用 | `ai/tools.py` 注册表 + `extensions/mcp_client.py` | 让 Bot 查天气、调内部 API、接入外部 MCP Server | 内置工具直接注册；MCP 已落地，支持 stdio / streamable_http / sse 三种传输，工具名 `mcp__<server_id 前20字符>__<tool>`（≤64 字符，单轮 run 最多 64 个工具），由 `BOT_MCP_*` 控制开关、白名单与超时 |
| Bot 触发策略 | `bots/triggers.py` | 群聊 @、关键词、主动回复、定时任务 | 新增策略类，不改消息处理 |
| 消息类型 | `messages` 的类型注册表（kind + content schema） | 图片、文件、语音、卡片、系统事件 | 注册新 kind；前端加渲染器 |
| 存储后端 | `core/storage.py` | 本地磁盘 → S3/MinIO → CDN | 换实现，不改业务 |
| 内容安全 | `moderation` 事件订阅 | 敏感词、审核 API | 订阅 MessageCreated 即可，可空实现 |
| 通知通道 | `notifications` 订阅 | 桌面通知、邮件、Webhook | 新增订阅者 |
| 认证方式 | `identity` 策略 | 手机验证码、OAuth、LDAP | 新增 provider，不动会话/消息 |
| 客户端壳 | `shared/platform` | Web 端、Electron、移动端 | 新增平台实现 + 对应 UI 适配 |
| 部署拓扑 | 见 §11 | 多实例、拆服务 | 先调部署，不先改代码 |

---

## 11. 部署形态与演进

**开发环境拓扑（M0 落地）**

```mermaid
flowchart LR
  DEV["uvicorn --reload<br/>:8000"] --> PG[("Postgres :5432")]
  DEV --> RD[("Redis :6379")]
  DEV --> MINIO[("MinIO :9000<br/>M3 启用")]
  TAURI["pnpm tauri dev"] --> DEV
```

**演进阶段**

| 阶段 | 形态 | 触发条件 | 需要的改动 |
| --- | --- | --- | --- |
| P0 单机单进程 | 1 个 uvicorn 进程 + PG + Redis | 首版/MVP | 无（当前默认） |
| P1 多 worker | uvicorn `--workers N` + Redis 广播投递 | 单进程 CPU 饱和 / 并发连接 > 1k | realtime 连接注册改 Redis 路由（代码已预留） |
| P2 拆 realtime | 长连接服务独立部署 | 长连接与业务互相影响、WS 发布频繁 | 部署拆分，模块代码不拆 |
| P3 拆 bot worker | 独立消费 AI 长任务 | 流式任务阻塞 API / 需要独立扩容 | 启用 ARQ/Taskiq 实现，独立进程 |
| P4 多实例/多租户 | 无状态水平扩展 | 真实用户增长 | 鉴权/限流/存储改造，属长期规划 |

> 原则：**先靠部署解决，再靠拆服务解决**；每次拆分都由指标触发，而不是预先设计。

---

## 12. 可观测性、安全与测试

### 12.1 可观测性

- 结构化日志：`request_id`（REST）/ `connection_id`（WS）/ `run_id`（AI）贯穿；
- 关键指标（规划，尚未接入采集/告警）：HTTP 延迟与错误率、WS/TCP 连接数/重连率、消息端到端延迟（发送 → 对方收到）、AI 首 token 延迟与总耗时、provider 失败率；
- 审计：登录/注册、成员移除/角色变更、消息撤回入 `audit_logs`（best-effort，仅元数据）。

### 12.2 安全基线

- 密码 Argon2id；access token 15m、refresh 轮换并绑定设备；
- 桌面端 refresh token / 文件密钥 / E2EE 私钥只进**安全存储**：Tauri 走 Windows DPAPI
  （用户作用域 + 应用熵，密文与 Windows 账户绑定），Web/非 Windows 走 WebCrypto AES-256-GCM
  加密仓库（不可导出密钥 + IndexedDB）；旧版 localStorage 明文在启动时自动迁移并删除（M1-SEC）；
- 所有会话/消息读写做**成员级越权校验**（不能只靠前端）；
- WS 首帧鉴权 + 连接级限流；消息发送频率限流（令牌桶）；
- 附件（M3）：类型白名单、大小上限、病毒扫描钩子、独立域名/签名 URL；
- AI 侧：prompt 注入防护（系统指令与用户内容分离、工具结果不回灌为指令）、密钥只存服务端；
- 依赖与密钥：`uv.lock` / `pnpm-lock.yaml` 锁版本，密钥走 `.env`（不入库），CI 加 secret 扫描。

### 12.3 测试策略

| 层级 | 范围 | 工具 |
| --- | --- | --- |
| 单元 | service 逻辑、序号分配、幂等、上下文构建、客户端同步引擎 | pytest / vitest |
| 集成 | 真实 PG+Redis 的 repository 与事件投递 | pytest + compose 服务 |
| 链路 | HTTP+WS 全链路（登录 → 建会话 → 发消息 → 收事件 → 补拉） | pytest e2e / 前端 MSW |
| 契约 | 生成物漂移检查；WS schema 校验器 | CI job |
| 桌面 | 启动/登录/收发消息主路径 | Playwright + Tauri driver（M3 起） |

### 12.4 客户端安全存储（M1-SEC）

敏感数据（refresh token、文件解密密钥、未来 E2EE 私钥）只经过 `SecureStorageAdapter` 落盘：

| 平台 | 实现 | 保护方式 |
| --- | --- | --- |
| Windows 桌面（Tauri） | `apps/desktop/src-tauri/src/secure_store.rs` | DPAPI `CryptProtectData`（用户作用域 + 应用熵），密文与 Windows 账户绑定；JSON 仓库整体加密，临时文件 + 原子替换 |
| Web / 非 Windows | `apps/desktop/src/shared/secure-store/vault.ts` | AES-256-GCM，密钥为不可导出 `CryptoKey`（IndexedDB 持久化），密文与密钥分开存放；IndexedDB 不可用时降级为内存仓库 |
| 能力探测 | `platform.secure` | Tauri 启动探测 `secure_storage_available`，不支持时自动回退 WebCrypto 仓库 |

- 旧版 localStorage 明文（`botchat.session.v1`、`botchat.files.address.*`）在启动时迁移进安全存储，
  **写入成功后才删除明文**；迁移失败保留旧数据，下次启动重试。
- 边界：DPAPI 防御"其他 Windows 账户 / 拷贝到其他机器"，不防御同一用户下已取得代码执行权的恶意程序；
  Web 实现同理（同源脚本可调用解密 API），仅作演示与兜底。
- 登出只清除登录会话；文件解密密钥按 Windows 账户（或浏览器 profile）隔离，保留在本机，
  以免重新登录后无法再解密自己的历史文件。多用户共用同一 Windows 账户不在威胁模型内。

---

## 13. 开发与运行环境要求

| 项 | 要求 | 说明 |
| --- | --- | --- |
| 操作系统 | Windows 10/11 x64（桌面端） | 服务端可运行于 Windows / Linux |
| Node.js | ≥ 22（建议 24 LTS） | 前端构建与 Tauri CLI |
| pnpm | 10.x | 仓库配置 hoisted 链接布局（ADR-0004） |
| Python | 3.13（uv 管理） | 服务端依赖由 `uv.lock` 锁定 |
| Rust | stable（MSVC 工具链） | 桌面端编译；Tauri 2 需要较新的 stable |
| VS C++ 生成工具 + Windows SDK | 必需 | 提供 MSVC 链接器 |
| WebView2 Runtime | Windows 10/11 通常内置 | 桌面端运行环境；安装包会自动引导安装 |
| PostgreSQL / Redis | 服务端生产依赖 | 本地可用 Docker Compose；体验模式可用 SQLite |
| Docker Desktop（可选） | 本地开发依赖 | 启动 PostgreSQL / Redis |

---

## 14. 风险与取舍

| 风险 | 影响 | 对策 |
| --- | --- | --- |
| Tauri 生态（自动更新/托盘/通知）成熟度不如 Electron | 桌面能力踩坑 | 优先用官方插件并锁版本；平台适配层隔离；ADR-0003 保留 Electron 退路 |
| Windows 包签名/更新通道 | 安装体验与安全性 | M1 起 CI 出未签名内测包；内网分发；上架前再买证书 |
| Python 长连接扩展性 | 并发连接与 AI 长任务互相影响 | 按 §11 分级演进；AI 任务走队列，不阻塞 API |
| 流式回复与消息序号一致性 | 消息乱序/丢字 | 流式不落库不占 seq，定稿一次性入库；断流定稿 partial |
| 客户端本地库与服务端不一致 | 重复/丢失消息 | `client_msg_id` 幂等 + `after_seq` 补拉 + 服务端为唯一权威 |
| 事件发布在事务外可能丢失（Bot 不回复） | 功能偶发失效 | 当前以事件重试 + 有界死信队列缓解；事务性 outbox 仍未引入 |
| IM + AI 双域范围膨胀 | 交付延期 | 里程碑门禁：M1 前不碰群聊/附件/RAG；§1.3 明确不做清单 |
| Python 3.14 依赖缺轮子 | 环境装不上 | 固定 3.13，uv 管理；CI 与本地一致 |
| 多人并行冲突（尤其 contracts） | 合并痛苦 | 契约变更单独 PR + CODEOWNERS 双人评审；目录所有权见 [collaboration.md](./collaboration.md) |

---

## 15. 已确认决策（M0 冻结）

| # | 决策点 | 结论（已确认） | 落地情况 |
| --- | --- | --- | --- |
| 1 | 桌面壳 | **Tauri 2**（`apps/desktop/src-tauri`） | ✅ 壳层与配置已就绪，CI 构建验证 |
| 2 | 首版登录方式 | **用户名 + 密码**（3-32 位小写字母/数字/下划线；密码 ≥8 位） | ✅ 注册/登录/刷新/登出全部实现并有测试 |
| 3 | 默认 AI Provider | **OpenAI 兼容协议**（DeepSeek/Qwen/OpenAI/vLLM 均可），本地 Ollama 兜底 | ⬜ M2 实现首个 adapter |
| 4 | 多端登录 | **单端登录**：新登录会撤销该用户其他活跃会话 | ✅ `SINGLE_DEVICE_LOGIN=true`，有集成测试 |
| 5 | E2EE | 首版不做 | — |
| 6 | 部署目标 | 先本地/内网单机 compose，公网后置 | ⬜ M3 补 prod compose / 反代 / 自动更新 |
| 7 | 包管理链接布局 | pnpm **hoisted**（Windows 兼容，见 ADR-0004） | ✅ `.npmrc` 已配置 |
| 8 | TypeScript 版本 | 固定 **5.9.x**（typescript-eslint 8.x peer 约束；7.x 暂不兼容） | ✅ 全仓 5.9.3 |

---

## 16. 当前实现状态

### 16.1 已完成

- **v1.1.5 Bot 扩展（Plugins / Skills / MCP）**：新增 `extensions` 模块，从 `BOT_EXTENSIONS_DIR`
  （默认 `extensions`）装载 `SKILL.md`、`plugin.json`、`mcp.json`、`mcp/*.json`；MCP 客户端支持 stdio / streamable_http / sse，
  工具名 `mcp__<server_id 前20字符>__<tool>`（≤64 字符，单轮 run 最多 64 个工具），单个 Server 失败仅记
  `bot_mcp_server_unavailable` 并跳过；路由前缀 `/api/v1/bots/extensions/*`。
- **v1.1.5 分层网络拓扑与遥测**：`GET /api/v1/network/overview` 提供主机 → 传输层（TCP/WS）→ 服务端 →
  联系人四列拓扑及 RTT/吞吐遥测；非管理员仅见自身连接且 `tcp_host` 置空。
- **v1.1.5 文件单缓存去重**：确定性/收敛加密；同一 owner 的同名同密文复用同一逻辑行，返回 `cached=true`。
- **工程底座**：Monorepo（pnpm workspace + uv）、根脚本、CI、Docker Compose 开发依赖。
- **服务端 core**：配置、结构化日志、异步数据库、Redis 降级、领域事件总线、统一错误模型、Principal 注册表、任务队列、存储抽象。
- **认证与用户**：注册 / 登录 / JWT / refresh token 轮换 / 单端登录 / 登出；用户资料与 Principal provider。
- **数据模型**：users、credentials、auth_sessions、conversations、conversation_members、messages + Alembic 迁移。
- **M1 服务端（会话/消息）**：conversations / messages 模块、会话内权限矩阵（`core/authz.py`）、会话列表未读聚合、
  消息 `seq` / 幂等 / 分页 / 撤回、领域事件；E2EE 公钥分发（`users.public_key`）与密文信封结构校验。
- **实验性通信层**：`apps/gateway`（Rust WS 网关；CI 仅编译检查；必须显式 `ROBOCHAT_GATEWAY_EXPERIMENTAL=1`、默认只绑本机、不参与发布/默认部署，正式入口仍是 server `/ws`，见 ADR-0005）。
- **实时通信**：WS v1 事件契约（29 个事件）、握手鉴权、心跳、连接管理、单实例保护、启动失败日志。
- **契约流水线**：Pydantic → OpenAPI / WS JSON Schema → TypeScript 类型；CI 逐字节校验零漂移。
- **桌面端**：Tauri 2 + React 19 + TypeScript + Tailwind；登录/注册、聊天占位页、平台适配层、平台无关 WS 客户端内核。
- **客户端同步内核（M1-CC）**：连接状态机、`sync/state` 基线与游标收敛、乱序缓冲/去重、
  保序 outbox、可注入缓存及断网恢复协调器；测试可脱离 React/Tauri 运行。
- **安装与分发**：NSIS 安装包（当前用户安装、免管理员）、WebView2 自动安装、代码签名流水线与 CI 签名密钥接入。
- **质量门禁**：服务端 ruff / mypy / pytest、前端 eslint / tsc / vitest / build、架构边界测试。

### 16.2 待实现

| 里程碑 | 内容 |
| --- | --- |
| M3-RELEASE | Tauri 自动更新、公开发布强制代码签名、指标/告警 |
| M3-NOTIFY | 系统托盘未读角标与点击跳转 |
| M3-USAGE | 管理端跨用户用量查询（需先引入全局 admin 角色） |
| M4 | RAG 知识库、多 Bot 编排、多端复用、内容安全钩子 |
| 工程 | SQLite Alembic 迁移 CI |

### 16.3 规划调整记录（设计演进）

| 规划项 | 当前实现 | 原因 |
| --- | --- | --- |
| 独立 `principals` 模块 | 注册表位于 `core/principals.py` | 纯抽象无需独立模块，依赖方向更简单 |
| `core/deps.py` 承载鉴权依赖 | 放在 `api/deps.py` | 鉴权依赖需要业务 service，避免 core 反向依赖 |
| 独立工程配置包 `packages/config` | 根目录共享配置 | 当前无多构建目标，避免过早抽象 |
| WS 前端运行时校验用 zod（规划） | 信封 zod 校验 + 生成类型静态约束 | 降低包体与维护成本 |
| 契约 CI 用 git diff 比较 | 生成脚本逐字节比对 | 本地/CI 行为一致，不依赖 git 索引 |
| 集成测试依赖 PostgreSQL | 认证链路 SQLite 跨方言；迁移由 CI 的 PG 覆盖 | 本地无需 Docker 也可运行测试 |
| Rust 独立通信网关 | `apps/gateway`（实验性原型，显式 opt-in，不参与发布） | 通信层可独立伸缩；**已决策**（[ADR-0005](./adr/0005-ws-entrypoint.md)）：正式入口为 server `/ws`，gateway 不得并行对外 |
| `messages.content` 明文 | 客户端 E2EE 密文信封（服务端只校验结构） | 隐私要求；代价是服务端无法检索/过滤 |
