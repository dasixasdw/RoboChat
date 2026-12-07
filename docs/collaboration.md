# 协作规范与里程碑

> 目标：让「人 + AI」或多人团队在同一仓库并行开发时，**冲突可预期、接口可冻结、进度可验收**。
> 关联：[总体架构](./architecture.md) · [实时通信协议](./protocol.md) · [数据模型](./data-model.md)

---

## 0. 当前状态

**M0 工程底座已完成并验证** ✅

- 已完成：Monorepo/根脚本、服务端 core、认证链路（用户名+密码、单端登录）、首批数据表与迁移、WS v1 契约与鉴权网关、契约生成流水线、Tauri 2 + React 桌面壳、CI 四 job。
- 未完成：会话/消息业务（M1）、WS 业务事件（M1）、Bot/AI（M2）、群聊/附件/通知（M3）。
- 实现状态与「规划 vs 实现」差异见 [architecture.md §16](./architecture.md#16-当前实现状态)。
- 下一步直接接 M1：`conversations`/`messages` service + `realtime` 业务分支 + `sync` + 桌面聊天界面。

**首次接手建议阅读顺序**：README → architecture.md（§1/§5/§6/§16）→ protocol.md（§3/§5/§6）→ data-model.md（§3/§4）→ 本文件 §2–§4。

---

## 1. 角色与模块归属

首版按「一个人负责一条纵切」组织，避免频繁跨文件改动同一区域。

| 角色 | 负责范围 | 主要目录（写入范围） | 必评审 |
| --- | --- | --- | --- |
| 架构/集成（Lead） | 契约、core 基础设施、跨模块集成、部署与 CI | `contracts/`、`apps/server/app/core/`、`apps/server/app/api/`、`deploy/`、`.github/`、根配置 | 全部 PR |
| 后端 A（IM 域） | identity、users、conversations、messages、sync、realtime | `apps/server/app/modules/{identity,users,conversations,messages,sync,realtime,presence}/`、`alembic/versions/` | Lead |
| 后端 B（AI 域） | bots、ai、usage、workers | `apps/server/app/modules/{bots,ai,usage}/`、`apps/server/app/workers/` | Lead |
| 前端（桌面） | 桌面壳、页面、features、client-core、ui | `apps/desktop/`、`packages/{client-core,ui,shared}/` | Lead（涉及契约时 + 后端） |
| 产品/验收（你） | 需求优先级、交互确认、版本验收 | 不改代码；在 issue/PR 提验收意见 | — |

**共享且高冲突区**（必须单人独占或串行）：

| 区域 | 规则 |
| --- | --- |
| `contracts/` + `packages/{api-client,ws-protocol}` | 契约变更单独 PR，Lead 评审；同一时间只允许一个契约 PR 打开 |
| `apps/server/alembic/versions/` | 迁移串行：合并前先 rebase 重生成，同一 PR 只含一个迁移 |
| 根配置（`package.json`、`pnpm-workspace.yaml`、`pyproject.toml`、`ci.yml`） | 由 Lead 修改，其他 PR 只提需求 |
| `apps/server/app/core/` | Lead 独占，其他模块需要的通用能力走 issue 提给 Lead |

### CODEOWNERS 草案（M0 落地）

```gitignore
# .github/CODEOWNERS
*                                   @lead
/contracts/                         @lead
/apps/server/app/core/              @lead
/apps/server/app/api/               @lead
/apps/server/app/modules/identity/  @backend-im
/apps/server/app/modules/users/     @backend-im
/apps/server/app/modules/conversations/ @backend-im
/apps/server/app/modules/messages/  @backend-im
/apps/server/app/modules/realtime/  @backend-im
/apps/server/app/modules/bots/      @backend-ai
/apps/server/app/modules/ai/        @backend-ai
/apps/desktop/                      @frontend
/packages/client-core/              @frontend
/deploy/                            @lead
/docs/adr/                          @lead
```

> 单人开发 AI 功能时，`@backend-ai` 可以就是「你 + AI 助手」的分工产物；CODEOWNERS 的意义是**明确写权限边界**，不依赖记忆。

---

## 2. 分支、提交与 PR

### 2.1 分支模型（trunk-based）

- `main` 始终可运行、可打包；**不建 develop 长期分支**。
- 功能分支：`feat/<模块>-<简短描述>`，例如 `feat/messages-seq-idempotency`。
- 修复：`fix/<issue号>-<描述>`；文档/杂务：`docs/…`、`chore/…`。
- 分支存活 ≤ 3 天，大功能拆小 PR（每个 PR ≤ ~400 行有效 diff 为宜）。

### 2.2 Commit 规范（Conventional Commits）

```
<type>(<scope>): <subject>

feat(messages): 分配会话内 seq 并校验 client_msg_id 幂等
fix(realtime): 断线重连后补发 failed 状态消息
docs(adr): 新增桌面壳选型 ADR-0003
chore(ci): 增加 contracts 漂移检查
```

- `type`: `feat|fix|refactor|test|docs|chore|perf|build|ci`
- `scope`: 模块名或目录（`messages`、`desktop`、`contracts`、`ci`）
- 一个 commit 只做一件事；格式化/重命名单独提交，避免淹没业务 diff。

### 2.3 PR 模板（M0 落地）

```markdown
## 变更内容
<!-- 做了什么、为什么 -->

## 影响面
- [ ] 涉及契约变更（contracts / WS 事件 / REST 字段）
- [ ] 涉及数据库迁移（alembic）
- [ ] 涉及新依赖（说明必要性）
- [ ] 涉及配置/环境变量（更新 .env.example）

## 验证方式
<!-- 命令、手动步骤、截图 -->

## 契约兼容性
- [ ] 兼容（只做加法）
- [ ] 破坏性变更（附升级说明与过渡方案，需 Lead 批准）
```

### 2.4 合并要求

- 至少 1 人 approve；契约/迁移/CI 变更需 Lead approve；
- CI 全绿（含契约漂移检查）；
- 使用 **Squash merge**，PR 标题即最终 commit 标题；
- 合并后删除分支；`main` 出现红 CI 为最高优先级修复。

---

## 3. CI 门禁（GitHub Actions）

| Job | 触发 | 内容 | 失败即阻塞合并 |
| --- | --- | --- | --- |
| `server` | PR / push | `ruff check` + `ruff format --check` + `mypy` + `pytest`（unit/integration）+ Alembic 真实 PG 迁移检查 | ✅ |
| `web` | PR / push | `eslint` + `tsc --noEmit` + `vitest` + `vite build` | ✅ |
| `contracts` | PR / push | 重新导出契约 + 重新生成客户端 → 逐字节比对 | ✅ |
| `gateway-check` | PR / push | `cargo fmt --check` + `cargo check --locked`（`apps/gateway`，Windows；实验性原型，不参与发布） | ✅ |
| `e2ee-e2e` | PR / push | 真实 SQLite 服务端 + 两客户端：ML-KEM/PolarLAC 加密发送、历史/WS/sync 解密、服务端零明文 | ✅ |
| `smoke` | PR / push | 启动 SQLite 服务端 → `scripts/smoke.mjs` 端到端冒烟 | ✅ |
| `desktop-check` | push main / 手动 | Tauri 壳 `cargo check`（Windows，PR 跳过以节省时间） | 告警 |

本地等价命令（pre-commit 钩子也调用同一套）：

```powershell
pnpm lint          # eslint + ruff
pnpm typecheck     # tsc + mypy
pnpm test          # vitest + pytest
pnpm contracts     # 导出 + 生成（提交前必跑）
pnpm gateway:check # apps/gateway 的 cargo fmt/check（实验性原型；运行需 ROBOCHAT_GATEWAY_EXPERIMENTAL=1）
pnpm smoke         # 服务端启动后的端到端冒烟
pnpm verify        # 上面全部串起来（PR 前自检）
```

---

## 4. 契约变更流程（最容易出问题的地方）

**唯一事实源**：服务端 `schemas.py` 中的 Pydantic 模型。

```text
1. 提出变更（issue 描述动机与影响面）
2. 修改服务端 schemas（REST 或 WS 事件）
3. pnpm contracts → 生成 contracts/*.json + packages/api-client + packages/ws-protocol
4. 同一个 PR 内完成：服务端实现 + 前端适配 + 生成物提交
5. PR 勾选兼容性；破坏性变更需 ADR 或升级说明
6. CI contracts job 校验无漂移；Lead 评审后合并
```

规则：

- **只做加法**：新增可选字段、新增事件类型；不改已有字段语义。
- 删除/重命名字段：先 deprecated（保留 2 个迭代），双写/双读过渡，客户端升级后再删。
- 禁止手改 `contracts/*.json`、`packages/api-client/generated/`、`packages/ws-protocol/generated/`。
- 前端需要新字段时，**先提契约 PR**（后端加字段），不要在客户端本地造字段。

---

## 5. 并行开发策略（接口先行）

1. **M0 先冻结 v1 契约与目录骨架**，之后各角色可并行：后端按模块实现，前端按 mock 开发。
2. 前端 mock：用 `contracts/openapi.json` + MSW 生成 mock handler（`pnpm gen:mocks`），WS 事件用 `ws-protocol` 里的 zod schema 造样例数据。
3. 后端未完成时，前端用 mock server 走通页面与状态；后端完成后切真实地址，不改业务代码。
4. 每个模块交付时同时更新：实现 + 测试 + 契约（如需要）+ 文档片段。
5. **跨模块需求**先写 issue，明确接口由谁提供、何时可用，再各自并行。

---

## 6. 开发环境与常用命令

### 6.1 环境要求（版本锁定）

| 工具 | 版本 | 说明 |
| --- | --- | --- |
| Node.js | 24 LTS | 已安装 v24.13.0 |
| pnpm | 10.x | 已安装 10.29.3；`corepack enable` 固定版本 |
| Python | **3.13（uv 固定）** | 用 `.python-version` 固定，避免过新版本兼容性问题 |
| uv | 0.12+ | 已安装 |
| Rust | stable（≥1.82）+ MSVC | 当前 1.81，需 `rustup update stable` |
| VS C++ 生成工具 + Windows SDK | 已安装（VS 18 Community） | Tauri Windows 编译必需 |
| WebView2 Runtime | 已安装 | Tauri 运行时 |
| Docker Desktop | CLI 已装，**启动后才可用** | Postgres/Redis/MinIO |
| git | 2.46 | M0 `git init` |

### 6.2 初始化命令（M0 落地后生效）

```powershell
# 1. 工具链
corepack enable
uv python pin 3.13
uv python install 3.13
rustup update stable

# 2. 依赖
pnpm install
uv sync --project apps/server

# 3. 启动开发依赖（先启动 Docker Desktop）
pnpm dev:infra

# 4. 数据库迁移
pnpm db:migrate

# 5. 起服务端（http://127.0.0.1:8000/docs）
pnpm dev:server

# 6. 起桌面端（Tauri dev 窗口）
pnpm dev:desktop

# 7. 契约生成（改协议后必跑）
pnpm contracts
```

> ⚠️ Windows 构建注意：若 PATH 中存在 MSYS2 的 `link.exe`，可能抢占 MSVC 链接器并导致 Tauri/Rust 构建报链接错误。
> 请在 Visual Studio Developer PowerShell 中构建，或调整 PATH 将 MSVC 工具链前置。

### 6.3 根脚本约定（`package.json`）

| 脚本 | 作用 |
| --- | --- |
| `dev:infra` / `dev:infra:down` | 起/停 Docker Compose 开发依赖 |
| `dev:server` | `uv run --directory apps/server uvicorn app.main:app --reload` |
| `dev:desktop` | `pnpm --filter @robochat/desktop tauri dev` |
| `build:desktop` / `build:web` | Tauri 打包 / 仅前端构建 |
| `contracts` / `contracts:check` | 导出契约 + 生成前端类型 / CI 零漂移校验 |
| `db:migrate` / `db:downgrade` / `db:revision` / `db:offline-sql` | Alembic 升级、回滚、新建、离线 SQL |
| `lint` / `typecheck` / `test` / `verify` | 质量门禁（web + py 分别执行） |

> M0 实际未引入 pre-commit（CI 已覆盖同等门禁）；如需本地钩子，M1 再加 `.pre-commit-config.yaml`。

---

## 7. 里程碑

> 人日为「一位熟练开发者」估算；AI 辅助实现可压缩编码时间，但**评审与联调**仍需真人投入。
> PR 描述请引用对应任务编号（如 `M1-MSG-2`）或关联 Issue。

### M0 工程底座与契约冻结（✅ 已完成）

| 交付物 | 验收标准 | 结果 |
| --- | --- | --- |
| Monorepo 骨架（pnpm + uv + 根脚本） | `pnpm install`、`uv sync` 成功 | ✅ |
| 服务端 core（config/logging/errors/db/redis/healthz） | `GET /healthz` 200，日志带 request_id | ✅ 冒烟通过 |
| Alembic + 首批迁移（6 张表） | 空库 `upgrade head` 成功、`alembic check` 无漂移 | ✅ 离线 SQL 通过；PG 校验在 CI |
| 契约流水线（OpenAPI + WS Schema → 前端类型） | `pnpm contracts` 生成物提交；CI 漂移检查通过 | ✅ 零漂移 |
| 认证链路（用户名+密码、单端登录、令牌轮换） | 集成测试覆盖注册/登录/刷新/登出/踢下线 | ✅ 集成测试覆盖（当前 61 tests） |
| Tauri 壳 + React 登录/占位页 + 平台适配层 | 前端可构建、脚本可跑 | ✅ `vite build` 通过；Rust 编译待正常环境 |
| CI 三业务 job + desktop-check | PR 全绿 | ✅ workflow 已提交 |
| 文档（架构/协议/数据/协作 + ADR） | 与实现同步 | ✅ 见 architecture.md §16 |

### M1 IM 主链路可跑通（✅ 已完成）

> 状态：conversations / messages / realtime / sync / 客户端加密（M1-E2EE）已完成并合入 main（服务端 93 tests + E2E smoke + E2EE E2E）；
> M1-CC 客户端同步内核已完成（24 个 Vitest）；M1-E2E 端到端链路已完成（真实服务端 + WS + 断线重连 + E2EE，CI `e2ee-e2e`）；
> M1-UI 桌面聊天界面已完成，M1 交付项全部落地。

| 交付物 | 验收标准 |
| --- | --- |
| conversations（单聊创建、列表、置顶/未读） | 两账号可建单聊并出现在对方列表 |
| messages（发送、seq、幂等、历史分页） | 重复 `client_msg_id` 只入库一次；seq 连续 |
| ✅ realtime 业务事件（message.send/read、typing）+ sync（state/after） | 在线实时收消息；断线重连补拉不丢不重 |
| ✅ client-core（连接/同步/outbox/缓存/恢复协调） | 断网恢复最终一致；核心逻辑脱离 UI 单测 |
| 桌面端：会话列表、消息流、输入框、发送状态、本地缓存、断线重连 | 冷启动先显示本地历史，再同步 |
| e2e 链路测试 | 登录→建会话→发消息→收事件→补拉 全绿 |

> 说明：原 M1 中的 identity/users 已在 M0 完成；401 自动刷新（refresh 链路）M1 在客户端补上。

### M2 Bot/AI 流式接入（约 3–5 人日，依赖 M1）

| 交付物 | 验收标准 |
| --- | --- |
| bots（CRUD、Bot 会话绑定、触发策略） | 会话内可添加/移除 Bot，能触发回复 |
| ai（OpenAI 兼容 Provider、上下文、流式 runner、超时/取消/partial 定稿） | 首 token < 3s（视网络）；取消后内容保留 |
| ai_runs 运行记录 + 错误码 | 每次回复有记录；失败前端可重试 |
| 桌面端：Bot 配置页、流式草稿气泡、运行错误展示 | 流式过程无闪烁、无重复气泡 |
| TaskQueue 接口 + worker 入口 | 关闭 worker 时 API 不阻塞（任务失败可观测） |

### M3 可用性加固与发布（约 4–6 人日）

已读/输入中/在线、桌面通知、群聊、附件、限流、审计、usage 配额、outbox、自动更新与内测分包、CI 出包。

### M4 智能增强（长期，按需）

RAG 知识库、工具调用/MCP、多 Bot 协作编排、Prompt 模板、Web 端/移动端复用 `client-core`。

---

## 8. M0 任务拆分（✅ 已全部完成，保留作为 M1 拆分模板）

| 编号 | 任务 | 写入范围（避免冲突） | 依赖 | 归属建议 |
| --- | --- | --- | --- | --- |
| T0.1 | Monorepo 骨架 + 根脚本 + 工具链固定 | 根配置 | — | Lead |
| T0.2 | 服务端 core + app factory + healthz | `apps/server/app/{main.py,core/}` | T0.1 | Lead |
| T0.3 | 数据层 + Alembic 首批迁移 | `apps/server/app/modules/*/models.py`、`alembic/` | T0.2 | 后端 A |
| T0.4 | 契约流水线（导出/生成/漂移检查） | `contracts/`、`scripts/`、`packages/{api-client,ws-protocol}` | T0.2 | Lead |
| T0.5 | Tauri 壳 + React 空壳 + 平台适配层接口 | `apps/desktop/`、`packages/shared` | T0.1 | 前端 |
| T0.6 | Docker Compose + CI | `deploy/`、`.github/` | T0.1 | Lead |
| T0.7 | 文档 + ADR 定稿 | `docs/`、`README.md` | 全部 | 全员评审 |

**并行规则**：T0.2/T0.3 与 T0.4/T0.5 可并行；T0.4 需 T0.2 的 `schemas.py` 骨架先合并（接口先行即可，实现可后补）；`alembic/versions/` 同一时间只允许一人写。

**M1 建议拆分**（沿用同一「写入范围隔离」思路）：

| 编号 | 任务 | 写入范围 | 依赖 |
| --- | --- | --- | --- |
| T1.1 | conversations service/router + 成员校验 | `modules/conversations/` | M0 |
| T1.2 | messages service（seq 分配/幂等/分页）+ 领域事件 | `modules/messages/`、`alembic/versions/` | T1.1 |
| T1.3 | realtime 业务事件 + sync REST | `modules/realtime/`、`modules/sync/` | T1.2 |
| T1.4 | 桌面会话/消息/输入框 + outbox 发送状态 | `apps/desktop/src/{features,pages}`、`packages/client-core/src/sync` | T1.3（契约先行可并行） |
| T1.5 | e2e 链路测试 + 文档同步 | `apps/server/tests/e2e/`、`docs/` | T1.1–T1.4 |

---

## 9. Definition of Done（PR 合并前）

- [ ] 实现符合架构分层（无跨模块直连 ORM；前端无 features 互相 import）
- [ ] 关键逻辑有单测；影响链路的改动有集成/e2e 覆盖
- [ ] `pnpm verify` 全绿（lint / typecheck / test / contracts 漂移）
- [ ] 契约变更已生成并提交，PR 勾选兼容性
- [ ] 数据库迁移可 `upgrade` / `downgrade`，`alembic check` 无漂移
- [ ] 配置项已写入 `.env.example` 并说明默认值
- [ ] 错误路径有明确错误码与日志（能定位到 request_id / run_id）
- [ ] 涉及架构决策的已补 ADR；README/文档同步
- [ ] PR 描述含手动验证步骤或截图（桌面端 UI 必附截图）

---

## 10. 协作节奏

| 节奏 | 内容 |
| --- | --- |
| 每日 | 15 分钟同步：昨天完成 / 今天计划 / 阻塞点（多人时） |
| 每个里程碑结束 | 演示 + 验收：按 §7 验收标准逐项过；未通过不进下一阶段 |
| 架构决策 | 写 ADR（`docs/adr/NNNN-*.md`），评审后合并；口头决策不算数 |
| 问题记录 | GitHub issue：`bug` / `feature` / `tech-debt` / `question` 标签 |
| 契约冻结 | M0 结束冻结 v1；之后每次变更走 §4 流程 |
