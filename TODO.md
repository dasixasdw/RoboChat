# RoboChat 开发任务清单（TODO）

> 面向所有贡献者的公开任务板：按 **里程碑 → 模块** 组织，每一项都可直接拆成 Issue / PR。
> 完成一项就把 `- [ ]` 改成 `- [x]`；提交信息与 PR 描述请引用任务编号（如 `M1-MSG-2`）。
>
> 相关文档：[README 模块开发状态](README.md#模块开发状态) · [architecture §16.2 待实现](docs/architecture.md#162-待实现) ·
> [collaboration §7 里程碑](docs/collaboration.md#7-里程碑) · [Definition of Done](docs/collaboration.md#9-definition-of-donepr-合并前)

## 使用方式

- **状态图例**：`- [ ]` 未开始 · `- [~]` 部分完成/有已知缺口 · `- [x]` 已完成；模块标题的 🚧 / ⬜ 表示「进行中 / 未开始」。
- **核对日期**：2026-12-05（对照 `main` `f21c7b8` 的代码、CI 与测试结果，见文末「状态核对记录 · 2026-12-05」）。
- **任务编号**：`<里程碑>-<模块缩写>-<序号>`，例如 `M1-CONV-2`。
- **认领**：在 Issue/PR 中注明任务编号；高冲突区（契约、迁移、`realtime`、`client-core`）建议先沟通再动手。
- **完成标准**：默认遵循 [Definition of Done](docs/collaboration.md#9-definition-of-donepr-合并前)（测试、契约、迁移、文档齐备）。

## 进度总览

| 里程碑 | 模块 | 状态 |
| --- | --- | --- |
| M1 | conversations ✅ · messages ✅ · realtime ✅ · sync ✅ · client-core ✅ · 聊天界面 / e2e ✅ | ✅ 已完成（服务端 + 桌面 + E2E） |
| M2 | presence · bots · ai（流式）· 运行记录 · Bot 管理 UI | ✅ 已完成（统一 Worker + Bot 集成 + E2EE + 流式 UI） |
| M3 | 群聊 · 附件 · 通知 · usage · 限流/审计 · 自动更新/发布 | 🚧 群聊/文件/通知/usage/限流/审计主体完成；自动更新、托盘角标、发布加固与部分客户端缺口待做 |
| M4 | 内容安全 · RAG · 工具调用/MCP · 多 Bot 编排 · Web/移动复用 | ⬜ 长期 |

---

## M1 · IM 主链路可跑通（✅ 已完成：服务端 + WS/同步 + 桌面 UI + E2E）

目标：两个账号可以创建单聊、实时收发文本消息、断线重连后增量补拉不丢不重，桌面端可用。

### M1-CONV · conversations 会话模块（✅）

- **路径**：`apps/server/app/modules/conversations/`（M0 已有模型）
- **职责**：会话与成员管理、单聊去重、会话列表（置顶/未读/排序）
- **依赖**：`users`、`core/principals`
- **任务**：
  - [x] M1-CONV-1 实现 `repository.py`：会话创建/查询、成员读写、按用户查会话列表
  - [x] M1-CONV-2 实现 `service.py`：创建单聊（双方无会话时新建、已有则复用）、成员校验、置顶/免打扰
  - [x] M1-CONV-3 实现 `router.py`：`POST /conversations`、`GET /conversations`、`GET /conversations/{id}`、`PATCH /conversations/{id}`（置顶/免打扰）
  - [x] M1-CONV-4 会话列表聚合：最后一条消息、未读数（基于 `conversation_members.last_read_seq`）
  - [x] M1-CONV-5 `schemas.py` 输出契约并重新生成 OpenAPI 类型（`pnpm contracts`）
  - [x] M1-CONV-6 单元 + 集成测试（两账号建单聊、重复创建复用、非成员访问 403）
- **验收**：两账号可建单聊并出现在双方列表；重复创建返回同一会话；非成员无法读写。
- **本次落地**：`repository.py` / `service.py` / `schemas.py` / `router.py` / `deps.py` 全部实现，
  另有 `core/authz.py` 提供会话内角色权限矩阵（owner/admin/member/bot，fail-closed）。
  集成测试见 `tests/integration/test_conversations_api.py`（4 个用例）。
  （M1-CONV-4 / M1-CONV-5 的遗留项已在后续提交补齐，见下方「补充记录」。）

### M1-MSG · messages 消息模块（✅）

- **路径**：`apps/server/app/modules/messages/`（M0 已有模型）
- **职责**：消息写入、`seq` 分配、幂等、历史分页、已读游标
- **依赖**：`conversations`
- **任务**：
  - [x] M1-MSG-1 `service.send`：事务内校验成员 → 分配 `conversations.last_seq + 1` → 写消息 → 更新 `last_message_at`
  - [x] M1-MSG-2 `client_msg_id` 幂等：重复发送只入库一次并返回原消息（并发由唯一索引兜底）
  - [x] M1-MSG-3 历史分页：`GET /conversations/{id}/messages?before_seq=&after_seq=&limit=`
  - [x] M1-MSG-4 已读：更新 `conversation_members.last_read_seq`，返回会话未读数
  - [x] M1-MSG-5 消息领域事件（`message.created` / `message.read`）供 `realtime` 与 `sync` 消费
  - [x] M1-MSG-6 测试：seq 连续无空洞、幂等、分页边界、未成员 403
  - [x] M1-MSG-7 撤回实时可见（2026-12-06）：服务端新增 `message.recalled` WS 事件
        （撤回不产生新 seq，`/sync/after` 补不到，必须主动广播）；客户端收到后把本地缓存改成
        `status=recalled` 并显示「[消息已撤回]」；消息气泡新增撤回入口（自己、120s 内）；
        新增 2 个 WS 集成用例 + 客户端应用撤回用例
- **验收**：重复 `client_msg_id` 只入库一次；同一会话 `seq` 连续唯一；分页不重不漏。

### M1-RT · realtime 业务事件（✅ 已完成）

- **路径**：`apps/server/app/modules/realtime/`（M0 已完成契约 + 鉴权/心跳）
- **职责**：`message.send` / `message.read` / `typing.*` 的业务分支与投递
- **依赖**：`messages`、`conversations`
- **任务**：
  - [x] M1-RT-1 `message.send` 分支：鉴权 → 校验成员 → 调 `messages.service.send` → 回执 `message.ack` → 投递 `message.created`
  - [x] M1-RT-2 `message.read` 分支：更新已读游标并广播 `receipt.read`
  - [x] M1-RT-3 `typing.start/stop` 分支：限流（默认 ≥1s）、仅投递给会话其他成员、不落库
  - [x] M1-RT-4 统一错误事件与错误码（非成员 `FORBIDDEN`、会话不存在 `NOT_FOUND`、频率限制 `RATE_LIMITED`；`ai.cancel` 仍返回 `NOT_IMPLEMENTED`，属 M2）
  - [x] M1-RT-5 更新 `contracts/ws-events.v1.json` 与生成类型；补 WS 集成测试
  - [x] M1-RT-6 收敛 WS 入口：明确 `apps/gateway`（实验性 Rust 网关）与 `apps/server/realtime` 的关系，避免同时对外暴露两套 `/ws`
- **验收**：在线成员实时收到消息；非成员被拒绝；未知事件返回明确错误码。
- **实现说明**：
  - 广播走**领域事件**：messages 入库后发布 `message.created` / `message.read`，
    `realtime/dispatcher.py` 订阅后下发——REST 与 WS 两条链路的在线推送行为一致，
    realtime 只依赖 messages 的公开事件契约，不碰其内部实现；
  - **WS 契约同步到 E2EE**：`message.send` 与 `message.created` 的 `content`
    由明文 `TextContent` 改为 `CipherEnvelope`（即 docs/protocol.md 记的「M1-RT-5 待同步项」），
    服务端只做结构校验、原样透传；
  - 幂等回执：`MessageService.send` 返回 `SendOutcome(message, duplicate)`，
    重复 `client_msg_id` 时回执 `duplicate=true`，且不重复广播；
  - 领域事件载荷补齐 `sender_display_name` / `sender_avatar_url` / `recipient_ids`，
    让 realtime 在事件回调里**不需要再查库**（避免在已提交事务的回调里嵌套事务）；
  - **WS 入口收敛（ADR-0005）**：正式唯一入口为 `apps/server` 的 `/ws`；`apps/gateway` 改为实验性原型，
    必须 `ROBOCHAT_GATEWAY_EXPERIMENTAL=1` 显式 opt-in、默认绑定 `127.0.0.1`、不参与发布/默认部署，
    禁止与正式入口同时对外暴露；新增架构守卫测试 `tests/architecture/test_ws_entrypoint.py` 防回归。

### M1-SYNC · sync 增量同步模块（✅ 已完成）

- **路径**：`apps/server/app/modules/sync/`（M1 新建）
- **职责**：会话级/全局增量游标与离线补拉
- **依赖**：`conversations`、`messages`
- **任务**：
  - [x] M1-SYNC-1 定义同步状态：各会话 `last_seq`、`last_read_seq`、未读、`server_time`
  - [x] M1-SYNC-2 `GET /sync/state`：返回会话列表基线 + 不透明游标（内联各会话 seq，无状态）
  - [x] M1-SYNC-3 `GET /sync/after?cursor=&limit=`：返回游标之后的会话变更与消息，分页上限保护
  - [x] M1-SYNC-4 与 `conversation_members.last_read_seq` 对齐；重复游标返回相同内容（客户端按 seq 去重）
  - [x] M1-SYNC-5 测试：断线后补拉不丢不重、分页收敛、游标过期返回全量重建策略
- **验收**：断线重连补拉不丢不重；冷启动可先展示本地缓存再增量同步。
- **实现说明**：
  - `apps/server/app/modules/sync/`：`cursor.py`（无状态、不透明游标，内联每个会话 seq；URL-safe base64）
    + `service.py`（state/after 编排、上限保护、过期策略）+ `router.py`；
  - `GET /sync/state` 返回会话摘要（`last_seq` / `last_read_seq` / `unread` / `last_message`）+ `server_time` + 游标；
  - `GET /sync/after?cursor=&limit=` 按会话 seq 增量补拉；单会话默认 50（最大 100）、全局默认 300 条上限，
    `has_more=true` 时客户端用返回的新游标继续循环；游标仅在拉完时才推进 `issued_at`，避免漏掉期间变更；
  - 游标过期（默认 7 天）或会话数超限（默认 200）返回 `full_resync_required=true`，客户端重新走 `state`；
  - 测试：新增 8 个同步集成用例（基线/幂等/分页不丢不重/新会话/已读对齐/过期/非法/越权隔离）；
    `scripts/smoke.mjs` 增加 sync E2E，CI Server job 增加 sync 测试步骤、Smoke job 覆盖增量同步。

### M1-SEC · 客户端安全存储（✅ 已完成 2026-12-02）

- **路径**：`apps/desktop/src/shared/secure-store/`（TS）+ `apps/desktop/src-tauri/src/secure_store.rs`（Rust）
- **职责**：refresh token、文件解密密钥、未来 E2EE 私钥的唯一落盘通道，杜绝 localStorage 明文。
- **任务**：
  - [x] M1-SEC-1 统一接口 `SecureStorageAdapter`（`get/set/remove/clear/isAvailable`），平台适配层注入
  - [x] M1-SEC-2 Tauri 实现：Windows DPAPI（用户作用域 + 应用熵）加密 JSON 仓库，临时文件 + 原子替换
  - [x] M1-SEC-3 Web 兜底：WebCrypto AES-256-GCM 加密仓库（不可导出 CryptoKey + IndexedDB），
        IndexedDB 不可用时降级为内存仓库
  - [x] M1-SEC-4 迁移：登录会话与文件分享地址从旧版 localStorage 明文迁移进安全存储，成功后才删明文
  - [x] M1-SEC-5 测试：Rust DPAPI 往返/错误熵/非法 key；TS 仓库往返/篡改/密钥丢失/并发；适配器回退；
        auth store 与文件密钥环的迁移用例
- **验收**：敏感数据不再明文落盘；升级用户自动迁移且不丢登录态/文件密钥；非 Windows/Web 自动降级。

### M1-UI · 桌面聊天界面（✅ 已完成）

- **路径**：`apps/desktop/src/`（`pages/chat`、`features/*`）
- **职责**：会话列表、消息流、输入框、发送状态、本地缓存、断线重连、E2EE 交互
- **依赖**：M1-CONV/MSG/RT/SYNC 契约、M1-CC 同步内核、M1-E2EE 客户端加密（ML-KEM + PolarLAC WASM）、
  `api-client` 领域方法、401 自动刷新、桌面组件测试脚手架（均已就绪）。
- **任务**：
  - [x] M1-UI-0 前置补齐：
    - [x] `api-client` 会话/成员/消息/同步/用户搜索/公钥运行时方法 + 401 refresh 单飞与重放（含测试）
    - [x] 用户资料/搜索接口：`GET /users/{id}`、`GET /users/search`、`POST /users/batch`（含测试）
    - [x] 401 自动刷新：`ApiClient` 单飞 refresh + 原请求重放；桌面 auth store 接入（`setTokens`）
    - [x] 组件测试脚手架：`@testing-library/react` + jsdom + vitest setup
  - [x] M1-UI-1 会话列表：置顶、未读数、最后一条消息、选中态、空状态/错误重试、新建会话入口
  - [x] M1-UI-2 消息流：历史分页、按 `seq` 排序去重、自动滚底、发送中/失败重试；实时/历史 E2EE 解密
  - [x] M1-UI-3 输入框：Enter 发送 / Shift+Enter 换行、字数限制；发送前加密并接入 outbox
  - [x] M1-UI-4 本地缓存：`client-core` 缓存 + 冷启动先渲染本地历史，再 `/sync/state` + `/sync/after` 增量
  - [x] M1-UI-5 401 自动刷新：access token 过期时静默续期并重放请求（含登录失效提示）
  - [x] M1-UI-6 连接状态：在线/离线/重连中提示；断线发送进 outbox，恢复后按序补发
  - [x] M1-UI-6b 网络延迟监测（2026-12-06）：心跳 `ping` 带 nonce、`pong` 回显后算 RTT
        （最近 5 次滑动平均），连接徽标显示 `在线 · 42ms` 并按阈值配色（<100 绿 / <300 琥珀 / ≥300 红）；
        60s 无 pong 触发看门狗主动断开重连（半开连接自愈），与 `docs/protocol.md` 的描述对齐
  - [x] M1-UI-6c 已读回执展示（2026-12-06）：消费 `receipt.read`，只给「我最新一条」消息标「已读」
  - [x] M1-UI-7 联系人/新建会话：用户搜索 → 创建单聊；支持输入用户 ID 兜底
  - [x] M1-UI-8 加密设置 / 算法切换：密钥初始化、公钥上报、成员公钥拉取、ML-KEM/PolarLAC 切换
  - [x] M1-UI-9 组件测试（vitest + testing-library）：消息去重、发送状态、缓存、真实 ML-KEM/PolarLAC、算法切换
- **验收**：两账号可实时聊天（服务端只见密文）；冷启动先显示本地历史再增量同步；断线重连不丢消息；
  可在设置中切换 ML-KEM / PolarLAC 并正常收发。
- **现状**：`apps/desktop` 共 **39 个测试文件 / 307 个用例**（2026-12-04 实测）；真实 Tauri 窗口的
  Playwright/Tauri driver E2E 尚未纳入 CI。
- **备注**：PolarLAC 为实验性算法，生产建议 ML-KEM；UI 只负责算法选择与状态展示。

### M1-CC · client-core 同步内核（✅）

- **路径**：`packages/client-core/src/`
- **职责**：平台无关的连接、重连、同步与 outbox
- **任务**：
  - [x] M1-CC-1 连接状态机：connecting / connected / reconnecting / offline，指数退避重连
  - [x] M1-CC-2 同步器：应用 `sync/state` 与会话游标，串行应用增量
  - [x] M1-CC-3 outbox：离线消息排队、重连后按序发送、失败重试与去重
  - [x] M1-CC-4 消息缓存抽象（注入存储实现，桌面 localStorage/IndexedDB）
  - [x] M1-CC-5 单元测试：重连、乱序、重复事件、outbox 幂等
- **验收**：断网/恢复场景下消息最终一致；核心逻辑可脱离 UI 测试。
- **实现说明**：`socket.ts` 提供连接状态机与有限重连；`sync.ts` 串行建立基线并缓冲乱序事件；
  `outbox.ts` 以 `client_msg_id` 去重、保序发送并区分可重试/永久失败；`cache.ts` 注入 JSON
  存储或异步 IndexedDB 实现；`runtime.ts` 在进入 connected 后先同步再冲刷 outbox。

### M1-E2EE · 客户端加密内核（✅ 已完成）

- **路径**：`packages/crypto/`（服务端兼容 v2 信封）
- **职责**：客户端端到端加密：KEM + HKDF + AES-256-GCM 信封
- **任务**：
  - [x] M1-E2EE-1 信封 v2：随机 DEK + AES-256-GCM 正文 + 按接收者 KEM 包裹
  - [x] M1-E2EE-2 ML-KEM-512/768/1024（`@noble/post-quantum`，FIPS 203）
  - [x] M1-E2EE-3 PolarLAC **真实 WASM 后端**（PQCP 源码 + Emscripten；LIGHT/128/256，已验证与 openHiTLS provider 互操作）
  - [x] M1-E2EE-4 服务端 `CipherEnvelope` 支持 v2（`kem_ct`）并保持 v1 兼容
  - [x] M1-E2EE-5 CI：crypto 单测 + 服务端 v2 信封集成测试
  - [x] M1-E2EE-6 客户端算法切换：`E2eeClient.setAlgorithm()/addAlgorithmKey()`，解密按信封 alg 自动识别
  - [x] M1-E2EE-7 服务端同时接收 KEM 与 LAC 信封（v2 结构校验；ML-KEM/PolarLAC 均有集成测试）；
    公钥包支持多算法（algorithm=MULTI，上限 16KB）
  - [x] M1-E2EE-8 端到端链路：`E2eeSession`（公钥发布/成员公钥拉取/加密发送/解密读取）
    + 真实服务端 E2E（注册→密钥分发→密文存储→历史/WS/sync 解密→PolarLAC 切换），CI `e2ee-e2e` job 覆盖
  - [x] M1-E2EE-9 PolarLAC 真实 WASM：PQCP 源码 + 最小 openHiTLS shim + Emscripten；
    产物 `packages/crypto/wasm/polarlac_kem.js`；与原生 provider 互操作验证通过
  - [x] M1-E2EE-10 桌面 UI 接入：密钥初始化、公钥上报、算法选择、收发加解密（`e2eeManager` + 设置页）
- **验收**：客户端可生成/解密 ML-KEM 与 PolarLAC 信封；服务端只存密文；CI 覆盖往返与篡改检测。
- **说明**：PolarLAC 已编译为单文件 WASM（约 57KB，产物入库）并接入客户端；PQCP 仍标注实验性，
  生产环境建议 ML-KEM / 标准算法并完成安全审计。

### M1-E2E · 端到端链路（✅ 已完成）

- **路径**：`packages/crypto/tests/e2ee-e2e.test.ts`、`scripts/smoke.mjs`；CI job `e2ee-e2e` / `smoke`
- **任务**：
  - [x] M1-E2E-1 脚本化链路：注册两账号 → 建单聊 → E2EE 加密发送 → WS `message.created` 解密 →
    **显式断开 WS → 离线期间发消息 → 重连 + `/sync/after` 补拉解密 → 重连后实时事件**（真实服务端）
  - [x] M1-E2E-2 纳入 CI：`e2ee-e2e` job（真实 SQLite 服务端 + 两客户端）；
    失败信息包含 HTTP 方法/路径/状态与 `X-Request-ID`，CI 保留服务端日志尾部便于定位
  - [x] M1-E2E-3 `scripts/smoke.mjs` 增加 WS `message.send` → `message.ack` + 对方 `message.created` 密文推送；
    文档与本任务同步更新
- **验收**：`登录→建会话→发消息→收事件→断线重连补拉` 全链路在 CI 通过。
- **实现说明**：E2E 同时覆盖 ML-KEM v2 信封（服务端零明文）、增量同步、WebSocket 实时事件、
  断线重连补拉与 PolarLAC WASM 算法切换；`smoke.mjs` 覆盖 WS 业务事件与已有同步/鉴权链路。

---

## M2 · Bot/AI 流式接入（✅ 已完成：AI/RUN + presence + Bot 管理/绑定/会话内 UI）

目标：会话内可添加 Bot，发送消息即刻触发 AI 流式回复，取消/失败行为明确。

### M2-PRES · presence 在线状态（✅ 2026-12-04；M2-PRES-4 多实例一致性待 Redis CI）

- **路径**：`apps/server/app/modules/presence/`（新建）
- **任务**：
  - [x] M2-PRES-1 在线状态存储（Redis 优先，降级内存）与 TTL 心跳续期
      `presence:online:<uid>` SETEX + 心跳续期；无 Redis 用内存实现（有 MAX_ENTRIES 上限）
  - [x] M2-PRES-2 `presence.update` 事件广播（仅会话相关成员）
      `ConversationService.peer_user_ids()` 计算广播范围；只有状态**变化**才广播，心跳不刷屏
  - [x] M2-PRES-3 查询接口：`GET /users/{id}/presence`、会话成员在线状态
      `GET /conversations/{id}/presence`；非共同会话的用户返回 403
  - [~] M2-PRES-4 测试：多实例下状态一致性（Redis）、断线后过期
      断线/TTL 过期、广播范围、接口鉴权已覆盖（11 例）；多实例 Redis 一致性待 Redis CI
- **验收**：在线/离线状态准确，输入中状态实时但可限流。

### M2-BOT · bots 模块（✅ 已完成）

- **路径**：`apps/server/app/modules/bots/`（新建）
- **任务**：
  - [x] M2-BOT-1 Bot CRUD：名称、头像、模型、System Prompt、采样参数、启用状态
  - [x] M2-BOT-2 会话绑定/解绑 Bot（作为 `principal_type=bot` 的成员）
  - [x] M2-BOT-3 触发策略：`@bot`、全部消息、指令 `/`；防自触发/循环触发
  - [x] M2-BOT-4 Bot 管理 REST + 契约导出与生成
  - [x] M2-BOT-5 测试：权限（仅本人 Bot）、绑定、触发去重（单元 + 密钥托管/E2EE 互操作测试）
- **验收**：会话内可添加/移除 Bot，能按策略触发回复。
- **本次落地**：`bots` 模块（Bot/BotKey CRUD、`BotKeyService` 主密钥托管、`BotPrincipalProvider`、
  `BotService.decrypt_message_for_bot` 受控解密、触发策略）+ `core/e2ee.py`（服务端 E2EE v2 信封，
  与 `packages/crypto` 逐字节对齐）+ `BotCryptoAdapter`（实现统一 Worker 的 `BotCryptoPort`，
  解密上下文/加密回复、缺密钥安全降级）。每个 Bot 独立 Principal + ML-KEM 密钥，凭证与用户
  E2EE 密钥分离，`BOT_MASTER_KEY` 未配置时创建/解密安全失败。
- **失败语义（本次补齐）**：Bot 上下文解密失败 → `BOT_CONTEXT_UNAVAILABLE`；回复加密失败 →
  `BOT_REPLY_ENCRYPT_FAILED`；服务端定稿失败 → `BOT_FINALIZE_FAILED`（错误码已同步
  `packages/shared`）。三者均使任务**明确失败**，不回退到依赖客户端的 `awaiting_finalize`
  流程；用户 AI 运行仍走客户端定稿、行为不变。触发层创建运行失败（缺 provider/api_key 等）
  不阻断消息主链路。
- **定稿语义（本次补齐）**：Bot **始终由服务端自动定稿**，`ai_bot_auto_finalize` 配置已废弃
  （保留字段兼容、不再影响行为）；只有用户 AI 运行会进入 `awaiting_finalize` 并发出
  `ai.finalize_required`（`can_auto_finalize=False`）等待客户端定稿。
- **测试（本次补齐）**：集成测试覆盖 Bot API（CRUD/密钥托管/受控解密/Principal）、绑定解绑、
  触发流程（提及触发/无提及不触发/幂等/防循环/缺 provider 不阻断消息）、发送者身份快照、
  Principal 消息发送；统一 Worker 覆盖 Bot 无加密适配器失败、`encrypt_reply` 抛异常失败、
  服务端自动定稿（含 `ai_bot_auto_finalize=False` 下仍自动定稿）、上下文解密、取消/重试、
  用户运行客户端定稿回归（`can_auto_finalize=False`）。

### M2-AI · ai 模块（✅ 已完成）

- **路径**：`apps/server/app/modules/ai/`（新建）
- **任务**：
  - [x] M2-AI-0 OpenAI-compatible 直连接口：用户输入 SK → 本机安全存储 → 服务端代理
        `/chat/completions` → 普通 JSON / SSE 流式回复；提供桌面 AI 助手页面与测试
  - [x] M2-AI-1 Provider 抽象 + OpenAI 兼容实现（DeepSeek/Qwen/OpenAI/vLLM）；Ollama 兜底
  - [x] M2-AI-2 上下文组装：最近 N 条消息 + System Prompt + 上下文窗口裁剪
  - [x] M2-AI-3 流式 runner：token 经临时草稿通道推送，定稿一次性入库并分配 `seq`
  - [x] M2-AI-4 超时 / 取消 / 断流：定稿规则与部分内容保留
  - [x] M2-AI-5 错误码与重试：鉴权失败、限流、超时、内容为空
  - [x] M2-AI-6 测试：mock Provider 的流式/取消/错误路径
  - [x] M2-AI-7 AI 安全加固：远端 Provider 强制 HTTPS（loopback 例外）、
        生产使用独立 `AI_RUN_ENCRYPTION_KEY`、run 创建前配额预检
- **验收**：首 token 延迟可观测（< 3s 视网络）；取消后内容保留；流式过程无重复气泡。

### M2-RUN · 运行记录与任务队列（✅ 已完成）

- **路径**：`apps/server/app/modules/ai/`（`ai_runs` 表）+ `core/tasking.py` worker
- **任务**：
  - [x] M2-RUN-1 `ai_runs` 模型与迁移：run_id、provider/model、耗时、token 用量、错误码、状态
  - [x] M2-RUN-2 TaskQueue 接口 + 内联实现 + 独立 worker 入口（关闭 worker 时 API 不阻塞）
  - [x] M2-RUN-3 失败可重试：重试次数上限、失败事件推送到客户端
  - [x] M2-RUN-4 查询接口：`GET /ai/runs/{id}`、会话内运行记录
- **验收**：每次回复有运行记录；失败前端可重试且可定位 run_id。

### M2-UI · Bot 管理 / 流式 UI（✅ 已完成）

- **任务**：
  - [x] M2-UI-1 Bot 列表与配置页（模型、Prompt、采样参数、测试连接）
  - [x] M2-UI-2 会话内绑定 Bot 入口与 Bot 成员标识
  - [x] M2-UI-3 流式草稿气泡：会话内 `message.delta/completed/failed` 草稿气泡与取消按钮
  - [x] M2-UI-4 运行失败展示与重试：会话内 Run 的 `run_id`/重试 UI（`ai.cancel`/`ai.retry`）
  - [x] M2-UI-5 组件测试：Bot 管理页 / 会话内 Run UI / 提及解析 / 草稿存储
- **验收**：Bot 配置可保存并生效；流式回复体验流畅。
- **本次落地**：`pages/bots`（列表/编辑）、`features/chat/bots`（绑定对话框、会话 Bot 解析）、
  `features/chat/streaming`（草稿气泡、Bot 身份、草稿 store）、`mentionParser`、`SenderAvatar`、
  消息发送者名称/头像快照持久化与 REST/WS 契约、前端 `ai.cancel`/`ai.retry` 事件适配。

---

## M3 · 可用性加固与发布（🚧 群聊/限流/审计/通知主体完成；会话内文件细节、自动更新、托盘与发布加固待做）

### 传输层 · B 路线（✅ 2026-12-06：自定义 TCP Socket）

- [x] 服务端 `realtime/frame.py`：5 字节头（`len:u32 + flags:u8`），zlib 压缩、半包/粘包、超长帧与压缩炸弹防护
- [x] 服务端 `realtime/tcp.py`：`asyncio.start_server` 监听 8001，与 WS 共用 `run_transport_session`（鉴权/路由/限流/广播/在线状态）
- [x] 桌面 Rust `tcp_client.rs`：`tcp_connect/tcp_send/tcp_close` + `tcp://open|frame|close` 事件，编解码与压缩
- [x] 前端 `tcpSocket.ts`：Tauri TCP ↔ `WebSocketLike` 适配；Tauri 壳内自动切 TCP，浏览器/测试保留 WS
- [x] 测试：帧单元测试、TCP 集成测试（鉴权/粘包/压缩/回执/广播）、Rust 编解码、前端适配
- [x] 部署：compose 映射 8001、`TCP_ENABLED/TCP_PORT`、客户端 `VITE_TCP_URL`，协议文档 `docs/tcp-protocol.md`

### M3-GROUP · 群聊（✅ 2026-12-05：服务端 + 客户端）

- [x] M3-GROUP-1 群会话创建、成员邀请/移除、群主/管理员角色校验
- [x] M3-GROUP-2 群消息广播、成员事件（`conversation.member.*`）契约与实现
- [x] M3-GROUP-3 群公告/群名/头像（`metadata` 扩展，服务端已支持）
- [x] M3-GROUP-4 测试：权限矩阵、成员变更后的历史可见性

- [x] M3-GROUP-C1 群发加密：发送时拉取会话全部成员 → 逐个取公钥 → 多接收者信封
      （`E2eeClient.encrypt` 的 keys 含自己与每位成员）；移除单聊限制，保留单聊公钥缓存/断网降级
- [x] M3-GROUP-C2 群管理 UI：`NewConversationDialog` 群聊模式、成员列表、邀请、移除、
      设/撤管理员、退群；**改群名/公告/头像编辑已补齐**（`ConversationSettingsDialog`，owner/admin 可见）
- [x] M3-GROUP-C3 成员/群资料事件：服务端 `dispatcher` 订阅 `conversation.member.*` 与
      `conversation.updated` 并下发 WS（收件人随事件下发，被移除者本人也收到）；
      客户端刷新会话列表/成员面板，群公告与群名变更实时生效
- [x] M3-GROUP-C4 退出后重新邀请：`add_members` 会重新激活 `left_at` 非空的成员并刷新 `joined_at`，
      重新邀请后成员可正常收发消息（`test_group_reinvite_api.py` 覆盖）
- [x] M3-GROUP-C5 群资料编辑 UI：群名/公告/头像编辑（`PATCH /conversations/{id}`）
- [x] M3-GROUP-C6 被移出/主动退群后的客户端处理：收到本人移除/退群事件或同步后会话消失时，
      禁用输入（清空选中会话）、清理消息与草稿、关闭相关弹窗并提示「已被移出/已退出」
- **验收现状**：可建群、拉人、发群消息且全员可解密；被移除者失去服务端访问且客户端立即退出会话；
  群名/公告/成员变化通过 WS 事件实时生效。

### M3-FILES · 文件传输（✅ 2026-12-02）

- [x] M3-FILES-1 存储抽象落地（`StorageProvider` / 本地磁盘，预留 S3/OSS）与内容寻址缓存
- [x] M3-FILES-2 上传/下载 REST + 配额与大小限制 + 分享令牌（轮换即失效）
- [x] M3-FILES-3 客户端加密（AES-256-GCM）与桌面端上传 UI（拖入 / 选文件 / 地址输入）
- [x] M3-FILES-4 测试：越权下载、大小/配额限制、令牌轮换、缓存引用计数回收
- [x] M3-FILES-5 配额原子性与磁盘水位：上传 body 前置限制、并发配额原子扣减、
  全局磁盘水位（`FILES_DISK_HIGH_WATERMARK_BYTES`，超限 413）、过期文件后台清理
  （`FILES_CLEANUP_INTERVAL_SECONDS`）已完成；失败上传的孤儿密文需客户端上报清理

### M3-FILES-CHAT · 会话内文件传输（🚧 主链路与重试已完成，进度/取消/清理待做）

> 现状：`kind=file` 消息、会话绑定、成员下载鉴权、客户端加密上传/下载、发送者自下载、
> `message_id` 回填、同步后文件元数据保留、失败重试已落地；进度/取消与孤儿密文清理仍有缺口。

**服务端**

- [x] M3-FILES-CHAT-1 数据模型：`files` 增加 `conversation_id`（可空）与 `message_id`（可空）；
      消息 `kind` 扩展 `file`；迁移与索引已有；桌面端 ACK 后调用 `POST /files/{id}/link` 回填 `message_id`
- [x] M3-FILES-CHAT-2 访问控制：会话内文件**仅会话活跃成员**可下载；
      被移出/主动退群后 403；非成员 403/404（fail-closed）；独立传输仍保留 owner + 分享令牌
- [x] M3-FILES-CHAT-3 文件消息契约：`kind=file` 的消息 `content` 仍为客户端加密信封，信封内引用
      `file_id` + 文件名/大小/MIME；文件密钥按会话成员逐人包裹（每成员一份），服务端只存密文
- [x] M3-FILES-CHAT-4 接口与校验：上传时校验上传者是否为该会话成员、文件大小/配额；
      `GET /files/{id}` 支持按会话成员授权；契约重新生成（OpenAPI + api-client 类型）
- [x] M3-FILES-CHAT-5 服务端测试：单聊成员下载、群成员下载、非成员 403、被移出后 403、
      配额/大小超限、同一密文跨会话缓存复用

**桌面端**

- [~] M3-FILES-CHAT-6 输入框「+」入口：已支持多选文件与失败重试；**未做**弹出菜单、待发送列表、上传进度、取消
- [~] M3-FILES-CHAT-7 拖拽发送：仅 Composer 区域支持高亮/多文件；聊天消息区尚未接入
- [~] M3-FILES-CHAT-8 发送链路：加密 → 上传（带 `conversation_id`）→ 逐人包裹 → `kind=file` → outbox；
      失败保留原始 File 可重试；**缺口**：失败时已上传密文仍会成为孤儿（需清理/配额回收）
- [~] M3-FILES-CHAT-9 文件消息气泡：文件名/大小/图标/发送中/下载、上传后回填发送者元数据（可直接下载）、
      同步后保留 `file` 元数据；**缺**上传进度
- [x] M3-FILES-CHAT-10 成员变化处理：发送时按当前成员包裹；被移出成员不能下载新文件；
      新成员看不到历史文件密钥；解密失败时提示“加入群聊前的消息可能缺少密钥”
- [~] M3-FILES-CHAT-11 客户端测试：`chatFile`/Composer/MessageBubble 单测、文件元数据回填/同步保留/
      分享入口语义单测已补；**缺** ChatPage 上传/下载/重试的端到端集成测试
- [x] M3-FILES-CHAT-12 文件消息链路修复：上传后回填发送者本地 `file` 元数据；ACK 后调用 `linkFile`；
      `mergeMessagesByConversation` 保留 `file/kind`；补同步后仍可下载的回归测试
- [~] M3-FILES-CHAT-13 文件发送体验：失败重试（保留原始 File 重走加密/上传）已完成；
      进度、取消待做；失败上传的孤儿密文清理需客户端上报（服务端无法从密文信封识别引用）
- [x] M3-FILES-CHAT-14 会话文件在 `/files` 分享页的语义：会话内文件隐藏分享/重置入口，
      并提示「仅会话成员可下载」

**验收现状**：主链路可用；发送者自下载、同步后文件元数据、`message_id` 回填、失败重试已达标；
上传进度/取消与孤儿密文清理仍未完成。

**非目标（后续）**：图片/视频缩略图与预览、断点续传、病毒扫描、发送前压缩。

### M3-NOTIFY · 通知（🚧 主链路完成：未读聚合 + 系统通知 + 窗口角标，2026-12-03）

- [x] M3-NOTIFY-1 未读聚合接口与 `notification.*` 事件
      `GET /notifications/summary` 返回总未读 / 免打扰未读 / 逐会话未读；
      消息入库时随领域事件下发 `notification.unread`（未读数已算好，realtime 回调不查库）；
      顺带修「发送即已读」——发送者不再把自己发的消息算成未读
- [x] M3-NOTIFY-2 桌面系统通知（Tauri notification 插件）+ 免打扰/静音生效
      `@tauri-apps/plugin-notification`（WebView2 无 Web Notification API）+ 浏览器 `Notification` 兜底；
      设置页新增通知开关与免打扰；会话静音 / 当前会话 / 窗口聚焦时不弹
- [~] M3-NOTIFY-3 托盘未读角标与点击跳转
      已做：窗口标题角标（`(3) RoboChat`）+ 通知点击跳转会话（Tauri `onAction` / 浏览器回调）；
      **未做**：系统托盘图标角标（需要 tauri `tray-icon` 特性 + 图标资源 + Rust 侧代码）；
      通知插件的 Rust 侧已由维护者补跑 `cargo check` 验证通过

#### M3-NOTIFY 体验增强（2026-12-04）

- [x] 通知正文带发送者与消息摘要：群聊显示「张三：今晚开会」，单聊直接显示摘要；
      文件消息显示 `[文件] 文件名`；解密失败/内容为空回退「收到一条新消息」，
      解密绝不阻塞或吞掉通知（`features/notifications/content.ts`）
- [x] 同会话连续消息合并：800ms 防抖窗口内只弹一条，多条时正文改为「收到 N 条新消息」，
      避免群聊连发把通知中心刷屏（`features/notifications/coalesce.ts`）
- [x] 点击通知时把窗口拉到前台（Tauri `getCurrentWindow().setFocus()`；Web 端 `window.focus()` 尽力而为）

### M3-USAGE · 用量与配额（🚧 主链路完成；管理端待做）

- [x] M3-USAGE-1 token 计量（按 Bot/用户/会话维度）与 `usage` 表
      触发层已把 Bot 运行归属到触发用户（`trigger_user_id`），Bot 用量计入该用户月度配额
      `usage_records`：用户必填，Bot / 会话 / run 可空（`bots`、`ai_runs` 属 M2，落表后再补外键），
      附 Alembic 迁移与三个维度索引；写入口只有内部 `UsageService.record()`（供 M2 AI runner 调用），
      **不对 HTTP 开放**——否则客户端可伪造用量
- [~] M3-USAGE-2 配额校验与超限错误码；管理端查询接口
      按 UTC 自然月累计，超限抛 `QUOTA_EXCEEDED`（413，detail 带 quota/used/requested）；
      `GET /usage/summary`（总额 + 剩余 + 按 Bot 汇总）、`GET /usage/records`（按 Bot / 会话过滤、分页）。
      **管理端（跨用户）查询未做**：本系统只有会话内角色、没有全局管理员，需先引入 admin 角色
- [x] M3-USAGE-3 前端展示用量与剩余额度
      设置页「用量与配额」：本月已用 / 配额 / 剩余 + 进度条（≥70% 琥珀、≥90% 红）+ 按 Bot 明细；
      配额为 0 时显示"未设置配额上限"
- [ ] M3-USAGE-4 管理端跨用户用量查询（需先引入全局 admin 角色）
- [x] M3-USAGE-5 配额并发原子性：`record()` 先用 `SELECT … FOR UPDATE` 锁用户行，再求和 + 写入

### M3-OPS · 限流、审计与 outbox（🚧）

- [x] M3-OPS-1 REST/WS 限流（Redis/内存窗口，降级内存）与 `429` 契约
      REST 已完成（Redis/内存、认证接口更严格、429 + Retry-After + X-RateLimit-*）；
      WS 连接上限/入站频率/发送超时已补齐（#21）；限流标识已改为按客户端 IP，换 token 无法绕过（#19）
- [x] M3-OPS-2 审计日志（登录、Bot 配置、消息撤回等敏感操作）
      `audit_logs` 表 + `AuditService`（best-effort）+ 事件订阅（成员移除/角色变更/消息撤回）+ 登录/注册直写；
      管理端查询需全局 admin 角色，暂未开放
- [x] M3-OPS-3 outbox/事件可靠性：投递失败重试与死信记录
      `EventBus` 单 handler 失败自动重试一次并记入有界死信队列（结构化日志 + `dead_letters()`）；
      持久化死信表待引入 admin 角色后补
- [x] M3-OPS-4 测试：限流边界（REST/WS）、审计主链路与消息撤回审计用例已覆盖
- [~] M3-OPS-5 限流与滥用防护加固：请求体上限、按 IP 限流、WS 连接/消息限流、限制慢消费者、
      全局磁盘水位已完成；`FORWARDED_ALLOW_IPS` 默认收敛到回环 + Docker 私网（可追加 CIDR），
      文件缓存过期/孤儿清理策略未做

### M3-RELEASE · 自动更新与发布（🚧）

- [ ] M3-RELEASE-1 Tauri 自动更新（签名 + 更新源）与回滚策略
- [ ] M3-RELEASE-2 内测/正式分包、版本号与发布检查清单自动化
- [x] M3-RELEASE-3 CI 出包完善：`release.yml` 已构建 MSI/NSIS、支持签名证书 secrets、
      生成 checksums 与 draft Release
- [~] M3-RELEASE-4 监控与日志采集：服务端结构化日志 + `/healthz` 已有；
      指标/告警、桌面崩溃日志上报未做
- [ ] M3-RELEASE-5 公开发布强制代码签名与校验清单（当前证书缺失时仍会产出未签名包）
- [~] M3-RELEASE-6 Release published 自动部署：GitHub Actions → GHCR → SSH →
      `scripts/deploy-server.sh`（备份/迁移/健康检查/镜像回滚）已加入；
      需配置 `production` environment、Deploy/GHCR secrets，并在真实服务器完成首次验证

---

## M4 · 智能增强（⬜ 长期，按需）

### M4-MOD · 内容安全（⬜）

- [ ] M4-MOD-1 消息内容审核钩子（同步/异步策略可配）
- [ ] M4-MOD-2 违规处理：拦截/告警/封禁与审计联动

### M4-RAG · 知识库（⬜）

- [ ] M4-RAG-1 文档导入、切片、向量化与检索接口
- [ ] M4-RAG-2 会话上下文与检索结果融合（引用来源）
- [ ] M4-RAG-3 管理界面与索引重建

### M4-SUMMARY · 群聊总结与待办（🚧 后端结构已落地）

- [x] M4-SUMMARY-1 统一 Provider 上的结构化 JSON 输出（总结/待办）
- [x] M4-SUMMARY-2 接口与返回模型、参数校验与错误码
- [ ] M4-SUMMARY-3 桌面端入口与群成员解密消息的自动提交（客户端 UI）

### M4-TOOLS · 工具调用 / MCP（🚧 本地 Function Calling 已落地）

- [x] M4-TOOLS-1 工具注册表与 JSON Schema 参数校验
- [x] M4-TOOLS-2 Function Calling 循环、轮数上限、参数/执行错误码
- [ ] M4-TOOLS-3 MCP 客户端与外部工具接入示例

### M4-ORCH · 多 Bot 编排（⬜）

- [ ] M4-ORCH-1 会话内多 Bot 路由（@ 指定、角色分工）
- [ ] M4-ORCH-2 串行/并行调用与结果汇总
- [ ] M4-ORCH-3 编排模板与可观测性（每步 run 记录）

### M4-MULTI · 多端复用（⬜）

- [ ] M4-MULTI-1 `client-core` 抽出 Web 适配，验证浏览器端可用
- [ ] M4-MULTI-2 移动端壳评估（Tauri 移动 / 原生）
- [ ] M4-MULTI-3 多端登录策略与设备管理（当前为单端登录）

---

## 工程与质量（跨模块）

- [~] X-CONTRACT-1 协议变更同步更新 `contracts/`、生成类型；`contracts:check` 已纳入 CI；
      `docs/protocol.md` 与兼容性说明仍需持续同步
- [ ] X-CONTRACT-2 契约兼容性检查（新增字段/事件向后兼容，破坏性变更走版本化）
- [~] X-MIGRATION-1 迁移 `upgrade` / `downgrade` 与 CI `alembic check` 已在 PG 覆盖；
      SQLite 迁移本身已兼容（`files_chat` 改 batch、revision id 长度已修正），但**缺 SQLite 迁移 CI**，见 X-SQLITE-1
- [~] X-TEST-1 关键链路已有 pytest/vitest/e2e；真实 Tauri UI E2E、桌面截图清单未纳入 CI
- [~] X-OBS-1 结构化日志与 `request_id` 已有；`conversation_id` / `run_id` 跨模块关联与指标/告警未完成
- [ ] X-DOCS-1 功能完成时同步 README 模块状态、architecture §16 与本清单勾选（README 仍有多处过期）
- [~] X-SEC-1 安全基线复查：限流绕过、上传/WS DoS、配额竞态、生产密钥强制项已修复；
      剩余 Tauri CSP、依赖审计、`FORWARDED_ALLOW_IPS` 收紧（见 X-SEC-2 / X-DEP-1 / M3-OPS-5）
- [x] X-CI-1 `apps/gateway` 编译检查纳入 CI（`cargo fmt --check` + `cargo check --locked`）
- [x] X-CI-2 E2E smoke 纳入 CI（SQLite 服务端 + `scripts/smoke.mjs`）
- [ ] X-CI-3 `main` 分支保护：要求 CI 通过、禁止 force push、至少 1 个 review
- [ ] X-CI-4 PR 阶段对 `apps/desktop/src-tauri/**` 变更执行 `cargo check`（当前仅 main/手动触发）
- [~] X-SQLITE-1 SQLite Alembic 兼容：`files_chat` 迁移已改用 `batch_alter_table`（PR #15 已合并，
      本地 SQLite 可 upgrade/downgrade）；**缺 SQLite 迁移 CI**，仅 PG 有 `upgrade → check → downgrade`
- [ ] X-DEP-1 依赖/供应链审计：`pnpm audit`、`pip-audit`、`cargo audit`、Dependabot、Actions SHA 固定
- [ ] X-SEC-2 Tauri 安全加固：启用 CSP、收紧 capabilities、发布强制代码签名

## 实现记录 · M1 服务端（会话/消息 + 权限 + E2EE）

已完成并打勾：M1-CONV-1/2/3/6、M1-MSG-1/2/3/4/6（见上方勾选）。

新增文件：

| 文件 | 作用 |
| --- | --- |
| app/core/authz.py | 会话内角色权限矩阵（owner/admin/member/bot，fail-closed） |
| app/modules/conversations/{repository,service,schemas,router,deps}.py | 会话 CRUD、单聊去重、成员、置顶/免打扰、已读游标 |
| app/modules/messages/{repository,service,schemas,router,deps,events}.py | 发送/seq/幂等/分页/撤回/领域事件 |
| app/modules/users 扩展 | 公钥上报与查询（E2EE 密钥分发） |
| alembic/versions/20261201_1200_add_user_public_key.py | 迁移 |
| tests/integration/test_{conversations,messages,public_key}_api.py | 13 个集成用例 |

测试：pytest 全绿（59 passed；补充后 61 passed），覆盖 seq 连续、幂等、分页边界、非成员 403、
明文被拒（422）、库里搜不到明文、撤回清空密文、公钥轮换。

- 说明：M1-CONV-4 / M1-CONV-5 / M1-MSG-5 已在后续提交补齐（见下方「补充记录」）；
- `M1-RT / M1-SYNC / M1-CC` 已完成；`M1-UI / M1-E2E` 继续推进。

### 补充记录（M1-CONV-4 / M1-CONV-5 / M1-MSG-5）

补齐 M1-CONV / M1-MSG 剩余项：

- `M1-CONV-4` 会话列表聚合：`ConversationOut.last_message`（seq 最大的那条，含加密信封、
  发送者、时间），一次性批量查询避免 N+1；空会话为 `null`。
  跨模块只读投影放在 `conversations/repository.py::last_messages`，避免 conversations→messages 服务循环依赖。
- `M1-CONV-5` 契约再生：`contracts/openapi.json` 与 `packages/api-client` 生成类型已随新字段更新，`contracts:check` 无漂移。
- `M1-MSG-5` `message.read` 领域事件：已读接口移到 messages 模块（`MessageService.mark_read`），
  更新游标后发布 `message.read`（`MessageReadPayload`），供 realtime / sync 订阅。

测试：新增 2 个集成用例（列表带最后一条消息、已读发事件），全套 61 passed。

---

## 实现记录 · 2026-12-02（M3-GROUP 群聊）

- **M3-GROUP-1** 群会话与角色：创建群（标题必填、创建者为 `owner`）、邀请/移除成员、
  新增 `PATCH /conversations/{id}/members/{member_id}` 调整角色（仅群主，`admin` ↔ `member`）；
  保护规则：不能移除/降级群主、不能把角色设成 `owner`、成员上限 200。
- **M3-GROUP-2** 成员事件与契约：新增 `conversations/events.py`，发布
  `conversation.member.joined` / `.left` / `.removed` / `.role_changed` / `conversation.updated`；
  `realtime/schemas.py` 增加对应服务端事件并重新生成 `contracts/ws-events.v1.json`
  与 `packages/ws-protocol` 类型（`pnpm contracts:check` 无漂移）。
- **M3-GROUP-3** 群资料：`PATCH /conversations/{id}` 支持 `title` / `avatar_url` / `announcement`，
  公告存入 `conversations.metadata.announcement` 并在 `ConversationOut.announcement` 返回。
- **M3-GROUP-4** 测试：`tests/integration/test_group_conversations_api.py` 7 个用例，
  覆盖权限矩阵（成员 403 / 管理员可邀请 / 群主专属操作）、成员变更事件、角色变更保护、
  以及"被移出者失去历史访问、新成员可见历史"。

验证：`pytest` 100 passed；`ruff` / `mypy(65 files)` / `contracts:check` 全通过。

---

## 实现记录 · 2026-12-02（M3-FILES 文件传输）

- **服务端 `files` 模块**（[`app/modules/files/`](apps/server/app/modules/files/)）：
  `POST /files`、`GET /files`、`GET /files/{id}`、`GET /files/{id}/meta`、
  `DELETE /files/{id}`、`POST /files/{id}/share`。
  上传 = 原始 `application/octet-stream` 请求体 + `filename` / `sha256` / `content_type` query，
  服务端校验密文摘要后按内容寻址落盘并记账。
- **密文缓存**：物理对象 `objects/ab/cd/<sha256>`，同一份密文只落盘一次
  （响应 `cached=true`），多用户共享同一物理对象；删除按引用计数回收；
  配额按上传者累计密文字节数计算，超限返回 `413 QUOTA_EXCEEDED`，单次超限返回 `413 PAYLOAD_TOO_LARGE`。
- **分享模型**：上传返回 `share_token`（库内只存 sha256）。下载时「所有者」或「持有效令牌」均可取回；
  无令牌的其他登录用户一律 404（不暴露文件是否存在）；`POST /files/{id}/share` 轮换令牌，旧地址立即失效。
- **客户端加密**（[`packages/crypto/src/file.ts`](packages/crypto/src/file.ts)）：
  每个文件随机 32B 密钥 + 12B IV，AES-256-GCM，AAD 绑定文件名（改名/换密文都会解密失败）。
  新增子路径导出 `@robochat/crypto/file`、`@robochat/crypto/bytes`，桌面端不再打包 PolarLAC WASM
  （产物 387KB → 369KB，构建告警消失）。
- **分享地址**：`robochat://file/<id>?s=<shareToken>#k=<key>&i=<iv>&n=<name>&t=<mime>`。
  密钥只放 URL 片段（浏览器不会随请求发送），服务端不可见；也接受
  `https://host/api/v1/files/<id>?s=...#k=...` 形式。本机按 fileId 把地址存进密钥环，便于再次复制。
- **桌面端**（[`apps/desktop/src/pages/files/FilesPage.tsx`](apps/desktop/src/pages/files/FilesPage.tsx)）：
  新增 `/files` 页面（聊天页右上角入口）：拖入 / 多选上传、地址输入取回并解密下载、
  我的文件列表（用量、复制地址、下载、重置链接、删除）。Tauri 窗口配置
  `dragDropEnabled: false`，让 WebView 把系统拖入转成 HTML5 `File` 事件。
- **配置**：`FILES_STORAGE_ROOT`（默认 `storage`）、`FILES_MAX_BYTES`（32 MiB）、
  `FILES_USER_QUOTA_BYTES`（512 MiB）、`FILES_RETENTION_DAYS`（0=不过期）；
  迁移 [`alembic/versions/20261202_1900_add_files.py`](apps/server/alembic/versions/20261202_1900_add_files.py)。
- **测试**：`tests/integration/test_files_api.py` 13 个用例（往返、缓存命中、匿名令牌下载、轮换失效、
  引用计数回收、越权删除 403、sha 不匹配/空文件 422、大小与配额 413、文件名清洗、未认证 401）；
  `packages/crypto/src/file.test.ts` 6 个；`apps/desktop/src/features/files/address.test.ts` 4 个
  （编解码/截断/HTTP 地址）+ `apps/desktop/src/pages/files/FilesPage.test.tsx` 2 个渲染用例。

验证：`pytest` 113 passed；`ruff` / `mypy(72 files)` / `eslint` / 各包 `tsc` / Vitest 全通过；
`contracts:check` 无漂移；另用真实 uvicorn（SQLite）跑了 25 项 HTTP 冒烟（上传/下载/匿名分享/
轮换/删除回收/超限）全部通过。

---

## 实现记录 · 2026-12-02（M1-SEC 客户端安全存储）

- **统一抽象**（[`apps/desktop/src/shared/secure-store/`](apps/desktop/src/shared/secure-store/)）：
  `SecureStorageAdapter`（`get/set/remove/clear/isAvailable`）由 `platform.secure` 注入，
  业务代码不再把敏感数据直接写 localStorage。
- **Tauri 系统级实现**（[`secure_store.rs`](apps/desktop/src-tauri/src/secure_store.rs)）：
  Windows DPAPI（用户作用域 + 应用熵）加密 `%LOCALAPPDATA%\RoboChat\secure\vault.bin`，
  临时文件 + 原子替换；`secure_storage_available/get/set/remove/clear` 注册进 `invoke_handler`。
- **Web 兜底**（[`vault.ts`](apps/desktop/src/shared/secure-store/vault.ts)）：
  AES-256-GCM + 不可导出 `CryptoKey`（IndexedDB 持久化），密文与密钥分开存放；
  IndexedDB 不可用时降级内存；Tauri 能力探测失败自动回退（`tauri.ts`）。
- **迁移**：`bootstrapAuth` / `bootstrapFileKeyring` 在渲染前执行，把旧 localStorage 明文
  （`botchat.session.v1`、`botchat.files.address.*`）写入安全存储**成功后再删除**；失败保留旧数据。
- **测试**：Rust 3 个（key 校验、DPAPI 往返、错误熵拒绝）；Vitest 新增 15 个
  （仓库往返/篡改/密钥丢失/并发、Tauri 适配器回退、auth 迁移、keyring 迁移）。

验证：`cargo check` / `cargo test`（3 passed）、desktop `tsc`、`eslint`、
`vite build`（支持 top-level await 的前置装载）、Vitest 22 passed。

---

## 实现记录 · 2026-12-02（服务端 Linux 适配）

- **容器镜像**（[`deploy/Dockerfile.server`](deploy/Dockerfile.server)）：非 root（uid/gid 10001）运行；
  密文存储固定 `/data/storage` 并要求挂载持久卷；新增入口脚本
  [`docker-entrypoint.sh`](deploy/docker-entrypoint.sh)（`AUTO_MIGRATE=true` 可自动迁移）；
  `exec` 启动保证 SIGTERM 直达 uvicorn；`--proxy-headers` 只信任 `FORWARDED_ALLOW_IPS`；
  新增 [`.dockerignore`](.dockerignore) 裁剪构建上下文。
- **生产编排**（[`deploy/compose.prod.yml`](deploy/compose.prod.yml)）：新增 `robochat_files_prod` 具名卷、
  `FILES_STORAGE_ROOT=/data/storage`、`stop_grace_period: 30s`、`init: true`；`.env.prod.example`
  补充 Linux `openssl rand -base64 48` 生成示例。
- **启动自检**（[`core/storage.py`](apps/server/app/core/storage.py)）：`prepare_storage_root` 在 lifespan
  校验目录可写，Linux 挂载卷权限问题启动即失败并给出 `FILES_STORAGE_ROOT` 提示，不再是首个上传 500。
- **Linux 开发体验**：新增 [`scripts/dev-server-sqlite.sh`](scripts/dev-server-sqlite.sh)，
  `package.json` 增加 `pnpm dev:server:sqlite:unix`。
- **裸机部署**：[`deploy/systemd/`](deploy/systemd/) 提供 unit、env 模板与安装说明；
  [docs/BUILD.md](docs/BUILD.md) §3 增加 Linux bash 命令、Docker 卷/权限说明与 §3.5 systemd。
- **CI**：新增 `server-image` job（ubuntu）构建镜像，并用 SQLite + `/tmp/storage` 跑
  healthz 冒烟与非 root（uid 10001）校验。
- **约束**：事件总线与 WebSocket 连接在进程内，**单进程部署**；横向扩展需先把事件总线换成 Redis pub/sub（M3-OPS）。

验证：`pytest` 115 passed（新增存储自检 2 个）；`ruff` / `mypy(72 files)` 通过；
`docker compose config` 解析通过（卷/环境变量生效）；镜像运行链路由 CI 的 `server-image` job 覆盖。

---

## 实现记录 · 2026-12-03（M3-GROUP 客户端：成员事件管理与权限管理）

- **M3-GROUP-C1 群发加密**：`features/e2ee/messageEncryption.ts` 由"只支持单聊"改为
  **按会话成员多接收者**：`getConversationRecipientIds()` 拉取未退出成员 →
  `resolveRecipients()` 逐个取公钥 → `encryptForRecipients()`。
  `E2eeClient.encrypt` 会自动把发送者本人加入接收者，保证能解自己的历史消息；
  单聊路径保留离线公钥缓存回退（群聊暂无离线缓存，断网发送会明确报错）。
- **M3-GROUP-C2 群管理 UI**：
  - `NewConversationDialog` 增加「单聊 / 群聊」模式；群聊模式支持群名 + 搜索多选成员。
  - 新增 `features/chat/members/MemberListDialog.tsx`：成员列表（昵称/角色徽章/群公告）、
    邀请成员、移除成员、设为/取消管理员、退出群聊，全部按权限矩阵门控。
  - 新增 `InviteMembersDialog.tsx`：搜索 + 多选 + 提交邀请。
  - `ChatPage` 增加会话标题栏（「当前会话：xxx」+ 群聊「成员」入口）。
- **M3-GROUP-C3 成员事件**：
  - `client-core` 未处理的服务端事件通过 `runtimeManager.subscribeServerEvents()` 分发；
  - `ChatPage` 订阅 `conversation.*`（member.joined/left/removed/role_changed/updated），
    收到后重新同步会话列表，并在成员面板打开时刷新面板数据。
- **权限管理（客户端镜像）**：新增 `features/chat/permissions.ts`，与后端 `core/authz.py`
  一一对应（owner/admin/member/bot × 10 个动作，fail-closed）；**服务端仍是唯一裁决点**。
- **API 客户端**：新增 `getConversation` / `updateConversation` / `addMembers` /
  `removeMember` / `updateMemberRole`。

测试：新增 17 个前端用例（权限矩阵 7、成员面板 5、建群 3、群发加密 2），
`apps/desktop` 276 passed；`typecheck` / `eslint` / `contracts:check` 全通过。

---

## 实现记录 · 2026-12-03（M3-FILES-CHAT 会话内文件传输）

**服务端**
- `files` 表新增 `conversation_id` / `message_id`（迁移 `20261203_1200_files_chat`，含外键与索引）；
- 上传支持 `conversation_id`：非会话成员 403（fail-closed）；
- **下载鉴权跟随会话成员**：会话内文件只有活跃成员可下载，被移出/主动退群后 403（上传者本人也失去权限）；
  独立传输（无 conversation_id）保持"仅上传者 + 分享令牌"；
- 新增 `POST /files/{id}/link`：发送成功后回填 `message_id`（仅上传者、同会话、不可重复）；
- `MessageKind` 增加 `file`；契约与 api-client 类型已重新生成。

**桌面端**
- 新增 `features/files/chatFile.ts`：本地 AES-256-GCM 加密文件 → 上传密文（带 conversation_id）→
  把 `file_id` + 名称/大小/MIME + 文件密钥放进**消息信封内 JSON** → 按会话成员逐人加密发送；
  接收侧：解密信封 → 下载密文 → 校验 sha256 → 用文件密钥解密 → 保存；
- 输入框「+」入口（多选）与**拖拽发送**（高亮提示、多文件）；
- 文件消息气泡：文件名/体积/图标/发送中/失败/下载按钮；文件消息失败不提供文本重试（需重新选择文件）；
- `ChatPage`：文件发送链（乐观气泡 → 上传 → 加密 → outbox，断网可重试）、下载解密保存、错误提示条；
  解密失败提示补充"可能缺少密钥：如加入群聊前的消息"。

**测试**
- 服务端 8 例：成员上传/下载、非成员 403、被移出后 403、退出后失去自己文件、link 校验、跨会话密文缓存复用、独立传输保持原行为；
- 前端 10 例：加密上传/g载荷解析/下载解密/sha 校验、加号多选、拖拽、文件气泡与失败态。
- 汇总：后端 **123 passed**、前端 **286 passed**；ruff / mypy / eslint / tsc / contracts:check 全通过。

---

## 实现记录 · 2026-12-03（服务端优化批次 1：限流 + sync N+1）

**M3-OPS-1 限流**
- 新增 `app/core/ratelimit.py`：Redis（INCR+EXPIRE，多实例一致）与内存滑动窗口（无 Redis 降级）；
  限流器异常 **fail-open**，不阻断业务请求；
- `RateLimitMiddleware`：认证类接口（login/register/refresh）阈值更严格；健康检查/文档豁免；
  以「token 哈希」或「IP」为标识（不解析 JWT、不存原始 token）；
- 超限返回 `429 + Retry-After + X-RateLimit-Limit/Remaining`，错误码沿用 `RATE_LIMITED`；
- 配置：`rate_limit_enabled / window_seconds / requests / auth_requests`。

**sync/after N+1 优化**
- 原实现每条会话 `messages.list_page` → 内部 `require_member`（2 次查询）+ 消息查询 = **3 次/会话**；
- 新增 `MessageService.list_after_unchecked`（仅 sync 使用，成员关系由 `list_for_user` 一次性确认），
  每会话降为 **1 次查询**；
- 回归测试 `tests/integration/test_sync_queries.py`：SQL 事件统计 SELECT 数量，
  断言「会话数 + 固定开销」预算，并校验返回内容一致。

**测试**：新增 14 例（限流单测 7 + 中间件 5 + sync 查询数 2）；后端 137 passed；
ruff / mypy / contracts:check 全通过。

---

## 状态核对记录 · 2026-12-04

对照 `main` `c7bf6da` 的代码、CI 与测试结果，统一更新本清单：

**已完成**
- M1 主链路：服务端会话/消息/实时/同步、桌面聊天 UI、client-core、E2EE 桌面接入、E2E。
- M2-AI / M2-RUN：OpenAI-compatible Provider、上下文裁剪、流式 Run、取消/超时/重试、运行记录、独立 worker。
- M3：群聊服务端与客户端主体、文件传输、会话内文件主链路、通知主链路、usage、REST 限流、sync N+1。
- M3-RELEASE-3：CI 已能构建 MSI/NSIS、签名证书 secrets、checksums 与 draft Release。

**验证快照**
- 后端 `pytest`：**164 tests collected**；`ruff` / `mypy` 通过。
- 前端 `apps/desktop`：**39 个测试文件 / 307 tests**；typecheck / build / eslint 通过。
- 主分支 CI：**8/8 success**（含 Desktop shell Rust、Contracts、E2E）。
- 契约：`contracts:check` 无漂移。

**仍未完成 / 已知缺口**
- M2：bots、Bot 管理与会话内 Run UI；presence 的多实例 Redis 一致性未测。
- M3-GROUP：群名/公告/头像编辑 UI；被移出/退群后的输入禁用与会话清理。
- M3-FILES-CHAT：`message_id` 未回填、发送者自下载无效、同步后 `file` 元数据丢失、
  进度/取消/失败重试缺失、会话文件 share 入口语义不一致。
- M3-OPS：WS 限流/连接上限缺失；`client_key` 可被任意 Authorization 头绕过；
  审计日志、outbox/死信、上传 body 上限、慢消费者保护未做。
- M3-RELEASE：自动更新、托盘角标、强制代码签名、指标/告警未做。
- X：SQLite Alembic 迁移失败、main 分支保护缺失、PR 阶段不跑 Rust、依赖审计/Dependabot 缺失、
  Tauri CSP 未启用、README 状态仍有过期。

> 风险排查详情见 2026-12-04 的审查记录（限流绕过、上传/WS DoS、SQLite 迁移、CSP、
> 依赖漏洞、配额竞态等）；对应任务已落在 M2-AI-7、M3-FILES-5、M3-OPS-5、M3-RELEASE-5、
> X-CI-3/4、X-SQLITE-1、X-DEP-1、X-SEC-2。

---

## 实现记录 · 2026-12-04（服务端小项：重新邀请 / 配额原子性）

- **M3-GROUP-C4**：`ConversationService.add_members` 不再对「已退出（`left_at` 非空）」的成员直接跳过，
  而是重置 `left_at = NULL` 并刷新 `joined_at`；重新邀请后成员可正常收发消息。
- **M3-USAGE-5**：`UsageService.record` 在求和前执行 `SELECT users.id … FOR UPDATE`，
  同一用户的并发 AI run 在配额检查上串行化（PostgreSQL 行锁；SQLite 由写事务串行化）。

---

## 实现记录 · 2026-12-04（M2-PRES 在线状态）

**服务端模块** `apps/server/app/modules/presence/`
- `store.py`：`PresenceStore` 协议 + `MemoryPresenceStore`（进程内、TTL、容量上限）
  + `RedisPresenceStore`（`SETEX` 续期、`presence:seen:<uid>` 保留最后在线、`MGET` 批量查询）
- `service.py`：`set_online` / `set_offline`（仅在状态变化时广播）、`touch`（心跳续期不广播）、
  `get` / `get_many`；广播范围由 `ConversationService.peer_user_ids()` 计算
- `events.py`：`presence.update` 领域事件（`PresenceUpdatePayload`）
- `router.py`：`GET /users/{user_id}/presence`（自己或有共同会话）、
  `GET /conversations/{conversation_id}/presence`（会话成员）
- `realtime`：网关连接建立 → 上线、断开 → 离线、任意一帧 → 心跳续期；dispatcher 推送
  `presence.update` 给相关成员
- 配置：`presence_enabled` / `presence_ttl_seconds` / `presence_last_seen_ttl_seconds`

**测试**：`tests/unit/test_presence_store.py`（5）+ `tests/integration/test_presence_api.py`（6）
覆盖 TTL 过期、状态变化去重、上线/离线广播、陌生人隔离、心跳续期、接口鉴权。

---

## 实现记录 · 2026-12-04（合并后加固：#15/#16/#17/#18 审查遗留）

四个 PR 合并进 main 后，按审查结论修掉 5 个阻断项（分支 `fix/post-merge-hardening`）：

- **`ai.finalize_required` 语义**：移除 `can_auto_finalize` 字段。该事件只在服务端**未**定稿时发出，
  旧字段在 Bot 运行且开关打开时恒为 true，客户端若据此跳过定稿会把运行永久卡在
  `awaiting_finalize`。契约（`ws-events.v1.json` / `ws-protocol` 生成物）已重新生成。
- **Bot 运行入口授权**：新增 `ConversationService.require_bot_member`，默认要求 Bot 是目标会话的
  活跃成员（`AI_BOT_REQUIRE_CONVERSATION_MEMBERSHIP=true`），避免单个内部令牌被用于任意会话；
  测试用 `_bind_bot` 模拟 M2-BOT 的会话绑定。
- **多设备在线状态**：网关只在「该用户最后一条连接断开」时置离线（`_mark_offline_if_last_connection`）；
  `touch` 在 TTL 过期后由心跳拉回在线时补发 `presence.update`。
- **重复邀请**：`add_members` 对同一请求内重复的 `member_ids` 去重，修掉复合主键冲突导致的 500。
- **通知聚焦**：`capabilities/default.json` 增加 `core:window:allow-set-focus`，
  否则 Tauri ACL 会静默拒绝 `setFocus()`。

验证：后端全量 pytest、ruff（check/format）、mypy、`contracts:check`、`pnpm typecheck:web`、`eslint` 全通过。

---

## 实现记录 · 2026-12-05（服务端可运维性：事件重试/死信、请求体上限、配额并发）

- **M3-OPS-3**：`EventBus` 对单个 handler 失败自动重试一次（50ms 退避），仍失败则写入有界死信队列，
  并输出 `event_handler_failed` 结构化日志；不影响其它订阅者，也不阻塞消息主链路。
- **M3-OPS-5（部分）**：
  - 限流标识改为**按客户端 IP**——之前按任意 `Authorization` 头哈希，旋转伪造 token 即可绕过；
  - `RateLimitMiddleware` 在读取 body 之前按 `Content-Length` 拒绝超大请求（413）：
    文件接口用 `files_max_bytes`，其它接口用新增的 `http_max_body_bytes`（默认 1 MiB）。
- **M3-FILES-5（部分）**：上传配额检查前锁上传者行（`SELECT users.id … FOR UPDATE`），
  避免并发上传同时通过配额检查；全局磁盘水位/清理策略仍待做。

---

## 实现记录 · 2026-12-05（M3-OPS-2 审计日志）

- `audit_logs`：动作/主体/目标/会话/IP/UA/request_id/detail/发生时间，三个维度索引；
- `AuditService.record()` **best-effort**：写失败只记日志 + 回滚，绝不影响业务；
- **事件订阅**而非到处插桩：`conversation.member.removed`、`conversation.member.role_changed`、
  `message.recalled` 由审计订阅者落库；`auth.register` / `auth.login` 在 IdentityService 直写；
- 不记录消息正文/文件内容，仅元数据；管理端跨用户查询待引入全局 admin 角色。

---

## 实现记录 · 2026-12-05（M2-AI-7 + M3-OPS-5 收尾）

- **M2-AI-7**
  - Provider 地址校验：远端必须 HTTPS，仅 `127.0.0.1/localhost/::1` 允许 HTTP；
  - 生产环境（staging/prod）必须显式配置 `AI_RUN_ENCRYPTION_KEY`，否则启动失败；
  - AI Run 创建前做配额预检（`UsageService.precheck_quota`），已用完直接 413。
- **M3-OPS-5**
  - WS 单用户连接上限 `ws_max_connections_per_user`（默认 5），超出返回错误并关闭；
  - WS 入站事件频率限制 `ws_max_events_per_second`（默认 30/s，滑动窗口），超限返回 `RATE_LIMITED`；
  - WS 发送超时 `ws_send_timeout_seconds`（默认 5s），慢消费者被断开，避免阻塞广播。

---

## 状态核对记录 · 2026-12-05

对照 `main` 最新主干（M2 Bot/UI 集成 + #19/#20/#21 + M3-GROUP / 会话内文件 / OPS 收尾）的代码、CI 与测试结果：

**已完成（本轮新增）**
- **M2**：`presence`（M2-PRES-1/2/3）、`bots`（CRUD / 密钥托管 / 会话绑定 / 触发策略）、
  Bot 管理与会话内流式 UI；Bot 运行统一走 Worker + 服务端 E2EE，Bot **始终服务端定稿**。
- **M3-GROUP**：`conversation.member.*` / `conversation.updated` 由 dispatcher 广播到 WS（收件人随事件下发，
  被移除者本人也收到）；新增群资料编辑弹窗（群名/公告/头像）；被移出/主动退群后立即退出会话、
  清空消息草稿、禁用输入并提示。
- **M3-FILES-CHAT**：上传后回填发送者文件元数据、ACK 后 `linkFile` 回填 `message_id`、
  同步合并保留 `file/kind`、失败保留原始 File 重试、`/files` 页对会话文件隐藏分享入口。
- **M3-OPS-1**：WS 连接上限、入站频率、发送超时；限流标识改按客户端 IP；请求体上限 `http_max_body_bytes`。
- **M3-OPS-2**：`audit_logs` 表 + best-effort 审计（登录/注册/成员移除/角色变更/撤回），撤回审计用例已补。
- **M3-OPS-3**：事件单 handler 重试 + 有界死信队列（`dead_letters()`）。
- **M3-FILES-5**：全局磁盘水位 `FILES_DISK_HIGH_WATERMARK_BYTES`（超限 413，带 `scope=server`）。
- **M2-AI-7**：Provider 远端强制 HTTPS（loopback 例外）、生产强制 `AI_RUN_ENCRYPTION_KEY`、
  run 创建前配额预检；部署侧已把该密钥接入 compose / `.env.prod.example` / DEPLOY.md。
- **未读语义**：只有「窗口打开且在前台看到」才推进已读游标；后台保持未读，回到前台补标。
- **迁移修复**：`files_chat` 改 batch（SQLite 兼容）；上游超长 revision id（37 字符）已缩短到
  `20261204_1500_sender_identity`，消除 PG `varchar(32)` 失败与双 head。

**验证快照**
- 后端 `pytest`：**269 tests / 50 个测试文件**；`ruff check` / `ruff format --check` / `mypy` 通过。
- 前端 `apps/desktop`：**53 个测试文件 / 469 tests**；`tsc` / `eslint` 通过。
- 主分支 CI：最近一次完整跑 **8/8 success**；本轮收尾提交由 CI 复验。
- 迁移：单头 `20261205_1200_audit_logs`；SQLite 上 `upgrade → downgrade -1 → upgrade` 通过。
- 契约：`contracts:check` 无漂移。

**仍未完成 / 已知缺口**
- M2-PRES-4：多实例 Redis 一致性、过期广播未测（本机/CI 无 Redis）。
- M3-GROUP：重新邀请是否恢复原角色待产品确认（当前保留原角色）。
- M3-FILES-CHAT：上传进度/取消、孤儿密文清理/配额回收、ChatPage 端到端集成测试。
- M3-OPS-5：失败上传的孤儿密文清理需客户端上报（`FORWARDED_ALLOW_IPS` 已默认收敛）。
- M3-RELEASE：自动更新、托盘角标、强制代码签名、指标/告警未做。
- M3-USAGE：管理端跨用户查询仍需全局 admin 角色（M3-USAGE-4）。
- X：SQLite 迁移 CI、main 分支保护、PR 阶段 Rust、依赖审计、Tauri CSP。
- 工程：仍有 CRLF 文件（与 `.gitattributes` 不符），待单独归一 PR + CI 守卫。

---

## 实现记录 · 2026-12-07（M4-VIZ 网络连接可视化）

对应实验要求「自定义功能」与验收中的连接管理展示，新增**主机—服务器连接拓扑视图**：

**服务端**
- `Connection` 记录传输类型（ws/tcp）、对端 IP/端口、连接时间、最后活动时间、出入事件数与
  （TCP 可精确统计的）出入字节数；会话循环每帧更新，`send_json` 更新出站计数。
- TCP 传输在帧读写处累计字节数；WS 无字节统计（显示为 —）。
- 新增 `GET /api/v1/network/overview`：服务器节点（版本/端口/TLS/运行时长）+ 按主机 IP 聚合 +
  逐连接明细；只读快照，连接表仍在进程内（多实例需下沉 Redis）。
- 启动时记录 `app.state.started_at`，用于运行时长。

**桌面端**
- 新增「网络拓扑」页（`/network`）：服务器节点卡片、连接/主机/用户统计、SVG 拓扑图
  （实线 TCP / 虚线 WS，绿=活跃、琥珀=空闲）、连接明细表（用户/传输/对端/时间/事件/字节）。
- 每 2 秒轮询刷新，支持手动刷新与错误重试；聊天页头部新增「网络拓扑」入口。

**测试**
- 后端：`test_network_overview.py`（聚合/计数/字节）+ `test_network_overview_api.py`（鉴权/连接可见/断开清空）。
- 前端：`NetworkPage.test.tsx`（数据渲染/空状态/错误重试）。
- 全量：后端 299 passed、前端 522 passed、契约无漂移。
