# 实时通信协议 v1

> 状态：草案（M0 冻结 v1 核心事件，之后只做加法） · 关联：[总体架构](./architecture.md) · [数据模型](./data-model.md)

本文约定客户端与服务端之间的 **REST** 与 **WebSocket** 两套通道。REST 负责「状态查询/补齐/管理类操作」，WebSocket 负责「实时事件 + 消息发送」。

---

## 1. 通道分工

| 通道 | 用途 | 地址 |
| --- | --- | --- |
| REST | 登录注册、列表查询、历史消息补拉、Bot 管理与扩展目录（`/bots/extensions/*`）、文件、网络拓扑（`/network/overview`）、设置 | `https://<host>/api/v1/*` |
| WebSocket | 消息发送、实时事件订阅、流式增量、输入中/在线状态 | `wss://<host>/ws` |

原则：**WS 只做「实时推送 + 低延迟上行」**；需要可靠重放的数据一律走 REST 按游标补拉（可缓存、可测试、可复用）。

> **唯一正式实现**：`apps/server/app/modules/realtime` 提供的 `/ws`。`apps/gateway`（Rust）仅为实验性原型，
> 必须显式 opt-in 且不参与发布/默认部署，**不得**与正式入口同时对外暴露（[ADR-0005](./adr/0005-ws-entrypoint.md)）。

---

## 2. 鉴权

### 2.1 REST

```http
Authorization: Bearer <access_token>
```

- access token 有效期 15 分钟，JWT；刷新走 `POST /api/v1/auth/refresh`（refresh token 轮换）。
- 401 语义：`TOKEN_EXPIRED`（可静默刷新后重试）/ `UNAUTHORIZED`（需重新登录）。

### 2.2 WebSocket

连接建立后 **5 秒内**必须发送首帧 `auth`，否则服务端关闭连接（`4401`）。不在 URL query 中携带 token，避免进入日志与代理记录。

```json
{ "v": 1, "id": "01JAX...", "type": "auth", "ts": 1767225600000, "data": { "token": "<access_token>" } }
```

成功回 `auth.ok`，之后连接进入正常通信；失败回 `error` 并关闭（`4403`）。

- 连接空闲心跳：客户端每 25s 发 `ping`；服务端回 `pong`；60s 无 pong 视为断线并触发重连。
- 心跳同时用于**网络延迟监测**：`ping` 携带 `nonce`，客户端用 `pong` 回显的同一 `nonce` 计算往返时延
  （最近 5 次滑动平均），在连接徽标上显示 `在线 · 42ms`。
- 服务端主动下线（重启/踢下线）：关闭码 `1012` / `4403`。

---

## 3. 事件信封

所有 WS 消息共用同一信封：

```json
{
  "v": 1,
  "id": "01JAX3M8Y6Q2E9V4R8N0T1K2C3",
  "type": "message.send",
  "ts": 1767225600000,
  "reply_to": "01JAX3M8...",
  "data": { }
}
```

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `v` | int | ✅ | 协议版本，当前 `1`；服务端拒绝不认识的高版本（`4400`） |
| `id` | string(ULID) | ✅ | 事件唯一 ID；客户端上行事件用于服务端回执关联 |
| `type` | string | ✅ | 事件类型，见 §4 / §5 |
| `ts` | int(ms) | ✅ | 发送方本地时间戳；**仅用于链路观测，排序一律用服务端 seq** |
| `reply_to` | string | ⭕ | 服务端下行时指向触发它的客户端事件 `id` |
| `data` | object | ✅ | 类型专属负载 |

兼容规则：**客户端忽略不认识的下行 `type`；服务端忽略不认识的上行字段**。删除/重命名事件需双版本过渡。

---

## 4. 客户端 → 服务端事件

| type | data | 说明 |
| --- | --- | --- |
| `auth` | `{ token }` | 首帧鉴权，见 §2.2 |
| `message.send` | `{ client_msg_id, conversation_id, kind, content, reply_to_message_id?, mentions? }` | 发送消息；`client_msg_id` 为客户端生成的 ULID/UUID，用于幂等 |
| `message.read` | `{ conversation_id, last_read_seq }` | 已读上报（单调递增，服务端取 max） |
| `typing.start` / `typing.stop` | `{ conversation_id }` | 输入中状态，节流 ≥1s，不持久化 |
| `ai.cancel` | `{ run_id }` | 取消正在进行的 AI 回复（M2） |
| `sync.request` | `{ conversation_cursors: [{conversation_id, after_seq}] }` | 可选：请求服务端通过 WS 补推（默认走 REST 补拉） |
| `ping` | `{ nonce }` | 心跳 |

> ✅ **E2EE 说明（M1-RT 已同步）**：REST 与 WS 两端的 `content` 都是客户端加密信封
> （`CipherEnvelope`，见 [data-model.md](data-model.md) §8），服务端只做结构校验、**任何路径都不解密**。
> 下文示例里的 `{"text": "..."}` 仅表示"客户端解密后的明文"，线上传输的始终是密文信封。
>
> **信封版本**：`v=1` 为 P-256 ECDH（`epk`）；`v=2` 为 KEM 信封（`kem_ct`，支持
> ML-KEM-512/768/1024；PolarLAC 通过 WASM/原生模块扩展）。客户端实现见 `packages/crypto`。
> 服务端对 KEM（ML-KEM）与 LAC（PolarLAC）信封**一视同仁**，仅校验结构；客户端可切换算法，
> 接收方按信封 `alg` 自动选择对应私钥。
>
> ⚠️ 兼容性：本次 `content` 从明文改为密文属于 **M1-RT 内的 pre-release 破坏性调整**（尚无生产客户端）；
> 新客户端必须发送/接收 `CipherEnvelope`，旧明文客户端会被校验拒绝。

`message.send` 的 `content` 按 `kind` 区分，v1 仅定义文本：

```json
{
  "client_msg_id": "01JAX4...",
  "conversation_id": "6f1c...",
  "kind": "text",
  "content": { "text": "你好，帮我总结一下今天的会议" },
  "reply_to_message_id": null,
  "mentions": []
}
```

---

## 5. 服务端 → 客户端事件

| type | data | 说明 |
| --- | --- | --- |
| `auth.ok` | `{ user, server_time, limits:{max_message_bytes, ws_outbox} }` | 鉴权成功，返回当前用户与限制 |
| `message.ack` | `{ client_msg_id, message_id, seq, created_at, duplicate }` | **已持久化**回执；`duplicate=true` 表示幂等命中重复发送 |
| `message.created` | `{ message }` | 正式消息（发送者本人也会收到，用于多端对齐） |
| `message.updated` | `{ message }` | 编辑/撤回/状态变更（`seq` 不变） |
| `message.delta` | `{ run_id, conversation_id, draft_id, bot_id, index, chunk }` | AI 流式增量（**临时态，不落库、不占 seq**） |
| `message.completed` | `{ run_id, draft_id, message }` | AI 回复定稿（含正式 `message_id` 与 `seq`），替换草稿 |
| `message.failed` | `{ run_id, draft_id, conversation_id, error }` | 本次 AI 回复失败（提供可重试标记） |
| `receipt.read` | `{ conversation_id, user_id, last_read_seq }` | 他人已读进度 |
| `typing` | `{ conversation_id, user_id, state }` | 输入中状态广播 |
| `presence.update` | `{ user_id, online, last_seen_at? }` | 在线状态变化 |
| `sync.required` | `{ reason: "reconnect" \| "gap" \| "server_restart" }` | 提示客户端发起 REST 增量同步 |
| `error` | `{ code, message, retryable, retry_after_ms?, detail?, reply_to? }` | 统一错误 |
| `pong` | `{ nonce }` | 心跳回应 |

> 说明：上例为契约 v1 的明文形态；实际存储与 REST 返回的 `content` 已是 E2EE 密文信封
> （见 [data-model.md](data-model.md) §8），WS 事件字段将在 `M1-RT-5` 后同步切换。
### 5.1 消息对象（`message`）

```json
{
  "id": "8d2f...",
  "conversation_id": "6f1c...",
  "seq": 1024,
  "sender": { "type": "bot", "id": "b07a...", "display_name": "会议助手", "avatar_url": null },
  "kind": "text",
  "content": { "text": "**会议纪要**\n1. ..." },
  "status": "active",
  "client_msg_id": null,
  "reply_to_message_id": null,
  "created_at": "2026-01-01T12:00:00Z",
  "edited_at": null,
  "ai": { "run_id": "r_01...", "provider": "deepseek", "model": "deepseek-chat", "tokens_in": 812, "tokens_out": 340 }
}
```

- `seq`：**会话内单调递增**，由服务端分配；跨会话不可比较。
- `status`：`active | edited | recalled | interrupted | deleted`。
- `ai` 字段仅 Bot 消息携带（M2）。

---

## 6. 投递语义

### 6.1 幂等

- `client_msg_id` 由客户端生成（ULID 或 UUIDv7），**重发必须复用同一个值**；
- 服务端唯一约束 `(sender_type, sender_id, client_msg_id)`；重复请求返回同一 `message_id/seq` 的 `message.ack`，且 `duplicate=true`；
- 客户端收到 ack 才把本地消息从 `sending → sent`；超时或断线时保持 `sending`，重连后按原 `client_msg_id` 重发。

### 6.2 顺序

- 同一会话内，客户端一律按 `seq` 排序渲染，不依赖到达顺序；
- 服务端保证同一连接上的事件按产生顺序写出；跨连接不保证；
- 客户端检测到 `seq > 本地最大 seq + 1`（缺口）时，暂停该会话新消息渲染 → 触发 REST 补拉 → 合并后再继续。

### 6.3 至少一次 + 幂等 = 恰好一次展示

服务端投递可能重复（重连、多实例重放），客户端按 `message.id` / `client_msg_id` 去重。**不要假设投递恰好一次**。

### 6.4 失败与重试

| 场景 | 客户端行为 |
| --- | --- |
| `error.retryable=true` | 按 `retry_after_ms` 退避重试（最多 3 次），仍失败标记消息为 `failed` 并展示重试按钮 |
| `RATE_LIMITED` | 停止重发，提示用户，按服务端返回的窗口恢复 |
| `VALIDATION_ERROR` | 不重试，本地标记失败 |
| `UNAUTHORIZED` / `TOKEN_EXPIRED` | 先刷新令牌；刷新失败回登录页 |

---

## 7. AI 流式回复协议

### 7.1 两阶段模型

```mermaid
sequenceDiagram
  participant C as 客户端
  participant S as 服务端
  participant W as Bot Worker
  participant L as LLM

  C->>S: message.send（用户消息）
  S-->>C: message.ack + message.created
  S->>W: 触发 Bot 任务（run_id）
  C->>C: 本地插入草稿气泡（draft_id，无 seq）
  W->>L: 请求（流式）
  loop 每个 chunk
    L-->>W: token
    W->>S: publish delta
    S-->>C: message.delta(run_id, draft_id, index, chunk)
    C->>C: 追加到草稿气泡
  end
  W->>S: 定稿：插入正式消息（分配 seq）
  S-->>C: message.completed(run_id, draft_id, message)
  C->>C: 用正式消息替换草稿气泡
```

**为什么流式内容不落库、不占 seq：**
1. `seq` 是持久消息的严格单调序号，不能为临时 token 大量消耗；
2. 允许中断/取消：取消时把已产生的 partial 定稿为 `interrupted` 消息（用户不丢内容）；
3. 多 Bot 并发时，草稿用 `draft_id` 隔离，最终顺序以落库 `seq` 为准。

### 7.2 规则

- `draft_id` 由服务端生成并在首个 delta 下发；客户端以 `(conversation_id, draft_id)` 为草稿键；
- `message.delta.index` 单调递增，客户端按 index 拼接（防止乱序）；
- 定稿后服务端下发 `message.created`（正式消息）与 `message.completed`（关联 draft），**两者都存在时以 message.id 去重**；
- 取消：客户端发 `ai.cancel {run_id}` → 服务端停止 provider 流 → partial 定稿为 `interrupted` 并发 `message.completed`（`status=interrupted`）；
- 超时：默认单次 run 90s 硬超时、首 token 30s 超时；超时按失败处理并保留 partial；
- 错误：`message.failed` 携带错误码（`PROVIDER_ERROR` / `QUOTA_EXCEEDED` / `CONTEXT_TOO_LONG` / `CANCELLED`），前端在草稿位置显示可重试错误。

### 7.3 多 Bot 并发

同一会话可绑定多个 Bot：各自独立 `run_id`、独立草稿。客户端按（触发消息 seq、Bot 在成员列表中的顺序）排列草稿；定稿后按真实 `seq` 归位。

---

## 8. 离线/增量同步

### 8.1 客户端本地状态

- 每个会话维护 `synced_seq`（本地已完整同步到的最大 seq）；
- 全局维护 `last_active_at` 与会话列表元数据（最后消息 seq、未读数）。

### 8.2 重连 / 冷启动流程

```mermaid
sequenceDiagram
  participant C as 客户端
  participant S as 服务端
  C->>S: WS 连接 + auth
  S-->>C: auth.ok
  C->>S: GET /api/v1/sync/state
  S-->>C: { server_time, conversations:[{id, last_seq, unread, last_message_preview}] }
  loop 每个 last_seq > synced_seq 的会话（并发受限 3）
    C->>S: GET /api/v1/conversations/{id}/messages?after_seq={synced_seq}&limit=200
    S-->>C: { items, next_cursor }
  end
  C->>C: 合并入库 → 刷新界面
```

- 服务端同时提供 `GET /api/v1/sync/after?cursor=`：一次拉取多会话增量（上图的逐会话补拉仍可用于精细控制）；
- 同步完成前 WS 仍可接收实时事件；但若事件 `seq` 造成缺口，按 §6.2 触发补拉；
- 服务端可能在 `auth.ok` 后立即下发 `sync.required`（服务端认为客户端落后太多时）；
- 冷启动优先渲染本地库（离线可用），同步在后台进行。

### 8.3 REST 同步接口

| 接口 | 说明 |
| --- | --- |
| `GET /api/v1/sync/state` | 同步基线：会话列表 + 各会话 `last_seq` / `last_read_seq` / `unread` + `server_time` + 不透明游标 |
| `GET /api/v1/sync/after?cursor=&limit=` | 游标之后的新消息与会话变更；返回新游标 + `has_more` + `full_resync_required` |
| `GET /api/v1/conversations/{id}/messages?after_seq=&limit=` | 单会话补拉（低层接口，用于精细控制/调试） |
| `GET /api/v1/conversations/{id}/messages?before_seq=&limit=` | 历史向上翻页 |

游标与增量规则：

- 游标是服务端签发的不透明字符串（base64url），客户端**只回传、不解析**；
- `state` 的游标以「每个会话当前 `last_seq`」为基线；`after` 返回该基线之后的新消息，
  消息按会话分组、组内按 `seq` 升序；
- **幂等**：重复回传同一游标返回相同内容，客户端按 `(conversation_id, seq)` 去重即可保证不丢不重；
- **分页上限**：每会话 `limit`（默认 50、最大 100）、全局 `SYNC_MAX_TOTAL_MESSAGES`（默认 300）、
  会话数 `SYNC_MAX_CONVERSATIONS`（默认 200）；触发上限时 `has_more=true`，用返回的新游标继续循环；
- **过期策略**：游标有效期 `SYNC_CURSOR_TTL_SECONDS`（默认 7 天），过期或会话数超限时
  `full_resync_required=true`，客户端重新调用 `state` 全量重建本地基线；
- 新会话与元数据变化（标题等）会出现在 `after.conversations`；`last_read_seq` / `unread` 与
  `conversation_members.last_read_seq` 同源（M1-SYNC-4）。

---

## 9. 输入中 / 已读 / 在线

| 能力 | 机制 | 约束 |
| --- | --- | --- |
| 输入中 | `typing.start/stop` → 服务端广播 `typing` | 节流 ≥1s；5s 无续发自动过期；不持久化、不发给自己 |
| 已读 | `message.read` 携带 `last_read_seq` → 服务端写 `conversation_members.last_read_seq` → 广播 `receipt.read` | 单调递增；只对单聊与群聊（M3）有意义；不逐条消息确认 |
| 在线 | WS 连接注册 + 心跳续期（Redis TTL） | 断线 TTL 到期后广播离线；仅好友/同会话可见（隐私边界 M3 收紧） |

---

## 10. 错误模型与错误码

### 10.1 结构

```json
{ "code": "RATE_LIMITED", "message": "发送过于频繁", "retryable": true, "retry_after_ms": 2000, "detail": { "scope": "message.send" } }
```

### 10.2 错误码表（REST 与 WS 共用）

| code | HTTP | WS 关闭码 | 含义 | 可重试 |
| --- | --- | --- | --- | --- |
| `VALIDATION_ERROR` | 422 | — | 参数校验失败 | ❌ |
| `UNAUTHORIZED` | 401 | 4403 | 未认证/登录失效 | ❌（需重新登录） |
| `TOKEN_EXPIRED` | 401 | 4403 | access token 过期 | ✅（刷新后重试） |
| `FORBIDDEN` | 403 | 4403 | 无权限（非会话成员等） | ❌ |
| `NOT_FOUND` | 404 | — | 资源不存在 | ❌ |
| `CONFLICT` | 409 | — | 状态冲突（如用户名占用） | ❌ |
| `PAYLOAD_TOO_LARGE` | 413 | — | 消息/附件超限 | ❌ |
| `RATE_LIMITED` | 429 | — | 触发限流 | ✅（按 retry_after_ms） |
| `INTERNAL_ERROR` | 500 | — | 服务端异常 | ✅（退避重试） |
| `PROVIDER_ERROR` | — | — | LLM 厂商错误 | ✅ |
| `QUOTA_EXCEEDED` | 429 | — | AI 配额用尽 | ❌ |
| `CONTEXT_TOO_LONG` | 422 | — | 上下文超模型窗口 | ❌（需清空/截断） |
| `BOT_CONTEXT_UNAVAILABLE` | 409 | — | Bot 无法解密会话上下文（无 Bot 密钥/格式不支持） | ❌ |
| `TOOL_NOT_FOUND` | 400 | — | 模型请求调用了未注册的工具 | ❌ |
| `TOOL_VALIDATION_ERROR` | 422 | — | 工具参数不合法 | ❌ |
| `TOOL_EXECUTION_ERROR` | 502 | — | 工具执行失败 | ✅（按上游策略） |
| `TOOL_LOOP_LIMIT` | 502 | — | 工具调用循环超过最大轮数 | ✅ |
| `AI_FEATURE_ERROR` | 502 | — | 结构化 AI 输出无法解析 | ❌ |
| `CANCELLED` | — | — | 用户取消 | ❌ |
| `PROTOCOL_VERSION_UNSUPPORTED` | — | 4400 | 协议版本不支持 | ❌（升级客户端） |
| `AUTH_TIMEOUT` | — | 4401 | 首帧鉴权超时 | ❌ |
| `SLOW_CONSUMER` | — | 4408 | 客户端消费过慢，服务端主动断开 | ✅（重连后补拉） |

---

## 11. 连接生命周期、背压与限流

### 11.1 重连策略

- 指数退避 + 抖动：1s、2s、4s、8s、16s、30s（上限），稳定 60s 后重置；
- 断线期间本地消息保持 `sending`，重连后按 §6.1 重发；
- `4403`（鉴权失败）：先尝试刷新令牌一次，仍失败回登录页；
- 应用进入后台/系统休眠恢复时：先探活再决定是否重连。

### 11.2 背压

- 服务端每连接有发送队列上限（默认 256 条，可配置）；超限 → 关闭连接（`4408`），客户端重连后靠 REST 补拉；
- 客户端渲染层对 delta 合并（每 16ms 批量 flush），避免每个 token 触发一次渲染。

### 11.3 限流（默认值，可配置）

| 维度 | 默认限制 |
| --- | --- |
| 消息发送 | 30 条 / 分钟 / 用户，突发 10 |
| WS 上行事件 | 60 条 / 分钟 / 连接 |
| 登录/刷新 | 10 次 / 分钟 / IP |
| AI 请求 | 由 `usage` 模块配额控制（M3） |
| 消息大小 | 文本 16KB（含 JSON），附件单独限制（M3） |

---

## 12. 版本演进

- 信封 `v` 为主版本；**v1 期间只做加法**（新增可选字段、新增事件类型）；
- 删除字段/事件需先标记 deprecated、保留至少 2 个迭代，并同步升级客户端；
- 破坏性协议调整 → `v: 2` + `/api/v2`，服务端双版本并存一个发布周期；
- 契约变更流程见 [collaboration.md](./collaboration.md)；生成物由 CI 校验。

---

## 13. 附：最小收发示例

**客户端发送**

```json
{ "v": 1, "id": "01JAX4S0K1", "type": "message.send", "ts": 1767225600000,
  "data": { "client_msg_id": "01JAX4S0K0", "conversation_id": "6f1c...", "kind": "text",
            "content": { "text": "帮我总结一下今天的会议" } } }
```

**服务端回执 + 广播**

```json
{ "v": 1, "id": "srv_01", "type": "message.ack", "ts": 1767225600120, "reply_to": "01JAX4S0K1",
  "data": { "client_msg_id": "01JAX4S0K0", "message_id": "8d2f...", "seq": 1024, "created_at": "2026-01-01T12:00:00Z", "duplicate": false } }
```

```json
{ "v": 1, "id": "srv_02", "type": "message.created", "ts": 1767225600121,
  "data": { "message": { "id": "8d2f...", "conversation_id": "6f1c...", "seq": 1024, "sender": { "type": "user", "id": "u_01", "display_name": "小明" }, "kind": "text", "content": { "text": "帮我总结一下今天的会议" }, "status": "active", "created_at": "2026-01-01T12:00:00Z" } } }
```

**AI 流式增量**

```json
{ "v": 1, "id": "srv_03", "type": "message.delta", "ts": 1767225601500,
  "data": { "run_id": "r_01...", "conversation_id": "6f1c...", "draft_id": "d_01...", "bot_id": "b07a...", "index": 0, "chunk": "**会议纪要**\n" } }
```

**AI 定稿**

```json
{ "v": 1, "id": "srv_04", "type": "message.completed", "ts": 1767225609000,
  "data": { "run_id": "r_01...", "draft_id": "d_01...",
            "message": { "id": "9e3a...", "conversation_id": "6f1c...", "seq": 1025, "sender": { "type": "bot", "id": "b07a...", "display_name": "会议助手" }, "kind": "text", "content": { "text": "**会议纪要**\n1. ..." }, "status": "active", "created_at": "2026-01-01T12:00:09Z", "ai": { "run_id": "r_01...", "provider": "deepseek", "model": "deepseek-chat", "tokens_in": 812, "tokens_out": 340 } } } }
```
