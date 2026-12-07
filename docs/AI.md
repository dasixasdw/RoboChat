# AI API 接入

RoboChat 提供一层 OpenAI-compatible Chat Completions 代理。桌面端用户只需输入服务商 API Key，
即可使用 OpenAI、DeepSeek、Qwen、vLLM 等兼容服务。

除独立 AI 对话外，M2-AI / M2-RUN 还提供会话内异步 AI 运行：

- 失败重试、首 token/总时长/空闲超时；
- `message.delta` 草稿流和 `ai.finalize_required` 完成通知；
- `ai_runs` 运行记录、耗时、token 用量和错误码；
- 客户端加密后一次性定稿为会话正式消息并分配 `seq`。

## 安全模型

- SK 由用户在桌面端输入，保存在 `SecureStorageAdapter`：
  - Windows/Tauri 使用 DPAPI；
  - Web 使用 WebCrypto AES-256-GCM 仓库；
  - 安全存储不可用时只保存在进程内存，不写 `localStorage`。
- 每次请求把 SK 放在 `X-AI-API-Key` 请求头；RoboChat 服务端只在本请求内使用，不落库、不写日志。
- 生产部署必须使用 HTTPS。RoboChat 服务端只负责代理，不提供多人共享或服务端保存 Key 的能力。
- 当前 HTTP 对话正文不会写入 RoboChat 数据库，也不会进入 IM 消息记录。

## 服务端配置

```dotenv
AI_API_BASE_URL=https://api.openai.com/v1
AI_DEFAULT_MODEL=gpt-4o-mini
AI_REQUEST_TIMEOUT_SECONDS=60
AI_MAX_MESSAGES=100
AI_PROVIDER=openai-compatible
AI_FALLBACK_TO_OLLAMA=false
AI_CONTEXT_MAX_MESSAGES=20
AI_CONTEXT_MAX_CHARS=32000
AI_TOOL_MAX_ROUNDS=8
AI_RUN_TIMEOUT_SECONDS=90
AI_FIRST_TOKEN_TIMEOUT_SECONDS=30
AI_STREAM_IDLE_TIMEOUT_SECONDS=30
AI_RUN_MAX_ATTEMPTS=3
AI_WORKER_ENABLED=true
BOT_EXTENSIONS_DIR=extensions
BOT_MCP_STDIO_ENABLED=true
BOT_MCP_ALLOW_USER_STDIO=false
BOT_MCP_STDIO_ALLOWLIST=npx,uvx,uv,node,python,python3,mcp-server
BOT_MCP_MAX_TIMEOUT_SECONDS=30
BOT_MCP_ALLOW_PRIVATE_URLS=true
```

Bot 扩展（Plugins / Skills / MCP）相关配置：

| 变量 | 默认值 | 语义 |
| --- | --- | --- |
| `BOT_EXTENSIONS_DIR` | `extensions` | 服务端扩展根目录（含 `skills/`、`plugins/`、`mcp.json`、`mcp/`），相对服务进程 cwd |
| `BOT_MCP_STDIO_ENABLED` | `true` | 是否允许 stdio MCP 子进程 |
| `BOT_MCP_ALLOW_USER_STDIO` | `false` | 普通用户能否提交自定义 stdio 命令；超管与服务端目录配置始终允许 |
| `BOT_MCP_STDIO_ALLOWLIST` | `npx,uvx,uv,node,python,python3,mcp-server` | 允许的 stdio 可执行文件 basename 白名单，支持逗号分隔或 JSON 数组 |
| `BOT_MCP_MAX_TIMEOUT_SECONDS` | `30` | 单次 MCP 握手 / 列表 / 调用的超时上限（≤120 秒） |
| `BOT_MCP_ALLOW_PRIVATE_URLS` | `true` | 是否允许 HTTP/SSE MCP 访问本机 / 内网；自托管默认允许，公网部署建议关闭 |

详见下文「Bot 扩展（Plugins / Skills / MCP）」。

`AI_API_BASE_URL` 指向服务商根地址，RoboChat 会请求：

```text
{AI_API_BASE_URL}/chat/completions
```

常用配置：

| 服务             | `AI_API_BASE_URL`             | 模型示例        |
| ---------------- | ----------------------------- | --------------- |
| OpenAI           | `https://api.openai.com/v1`   | `gpt-4o-mini`   |
| DeepSeek         | `https://api.deepseek.com/v1` | `deepseek-chat` |
| Qwen（兼容模式） | 以服务商文档为准              | `qwen-plus`     |
| vLLM             | `http://127.0.0.1:8001/v1`    | 已部署模型名    |

## REST 接口

### 获取非敏感配置

```http
GET /api/v1/ai/config
Authorization: Bearer <robochat-access-token>
```

### 非流式对话

```http
POST /api/v1/ai/chat
Authorization: Bearer <robochat-access-token>
X-AI-API-Key: sk-...
Content-Type: application/json
```

```json
{
  "model": "deepseek-chat",
  "messages": [{ "role": "user", "content": "你好" }],
  "stream": false
}
```

### 流式对话

把 `stream` 改为 `true`，响应类型为 `text/event-stream`：

```text
data: {"type":"delta","content":"你"}

data: {"type":"delta","content":"好"}

data: {"type":"done"}

data: [DONE]
```

桌面端 AI 助手页面会自动组装对话历史并消费这些事件。Bot 管理、会话内上下文注入、
取消运行和运行记录已由 M2-AI / M2-RUN 提供。

## 工具调用（Function Calling）

`POST /api/v1/ai/chat` 在 `tools` 非空且 `stream=false` 时自动进入工具调用循环，
而不是单次完成请求。
服务端会按「模型返回 `tool_calls` → 校验并执行本地工具 → 以 `role="tool"` 回填结果 → 再次请求」
循环，直到模型给出最终文本或达到 `AI_TOOL_MAX_ROUNDS`。
最终 `AIChatOut.usage` 会汇总工具循环中所有模型请求的 token 用量。

### 请求参数格式

`tools` 使用 OpenAI-compatible 结构：

```json
{
  "messages": [{ "role": "user", "content": "现在几点了？" }],
  "tools": [
    {
      "type": "function",
      "function": {
        "name": "get_current_time",
        "description": "获取当前 UTC 时间",
        "parameters": {
          "type": "object",
          "properties": {
            "timezone": { "type": "string", "description": "IANA 时区，例如 Asia/Shanghai" }
          },
          "additionalProperties": false
        }
      }
    }
  ],
  "tool_choice": "auto"
}
```

### 模型工具调用与结果回填结构

模型返回的 `AIChatOut.tool_calls` 为：

```json
{
  "content": "",
  "tool_calls": [
    {
      "id": "call_abc",
      "type": "function",
      "function": { "name": "get_current_time", "arguments": "{}" }
    }
  ]
}
```

执行后，工具结果作为 `role="tool"` 消息回填，`content` 是 JSON 序列化后的返回值，
`tool_call_id` 与原调用 ID 对应：

```json
{ "role": "tool", "content": "{\"iso\":\"2026-12-06T12:00:00+00:00\"}", "tool_call_id": "call_abc" }
```

内置工具见 `GET /api/v1/ai/tools`，共 **7 个**：`get_current_time`、`calculator`、`echo`、
`get_conversation_history`、`create_todo`、`get_pending_todos`、`complete_todo`
（以 `apps/server/app/modules/ai/tools.py` 为准）。会话历史与待办工具在 Bot 运行中
由 Worker 固定到当前会话，模型无法通过参数读取其它会话。
后续服务器后台 / Bot 层可通过 `app.modules.ai.tools.ToolRegistry` 注册新工具；
Provider、Worker 与工具调用循环无需改动。

工具循环最多 `AI_TOOL_MAX_ROUNDS`（默认 8）轮；模型调用了本次请求未声明的工具时
返回 400 `TOOL_NOT_FOUND`，超过轮数上限则以 502 `TOOL_LOOP_LIMIT` 终止。

安全边界：请求中声明的每个工具都必须已经注册在服务端 `ToolRegistry`，且模型只能调用
本次请求显式声明的工具。执行参数校验时使用服务端注册表里的规范 JSON Schema，
不接受请求方伪造同名工具的参数定义。工具名不可重复注册，声明不存在的工具或调用未声明的
工具都会返回 `TOOL_NOT_FOUND`。

注册自定义工具的最小示例：

```python
from typing import Any

from app.modules.ai.tools import get_default_tool_registry


class LookupMemberTool:
    name = "lookup_member"
    description = "按显示名查询当前会话成员"
    parameters = {
        "type": "object",
        "properties": {"display_name": {"type": "string"}},
        "required": ["display_name"],
        "additionalProperties": False,
    }

    async def execute(self, arguments: dict[str, Any]) -> dict[str, Any]:
        # 生产实现必须在这里再次校验调用者权限，不能只依赖模型判断。
        return {"display_name": arguments["display_name"], "found": False}


get_default_tool_registry().register(LookupMemberTool())
```

工具执行返回值会由框架 JSON 序列化为 `role="tool"` 的 `content`。若执行抛出 `AppError`，
运行会以对应的 `TOOL_VALIDATION_ERROR` 或 `TOOL_EXECUTION_ERROR` 终止；若持续返回工具调用
且超过 `AI_TOOL_MAX_ROUNDS`，则以 `TOOL_LOOP_LIMIT` 终止。

## 群聊总结与待办提取

E2EE 下服务端不保存明文，因此这两个接口由调用方（桌面端 / Bot 层）在本地解密消息后
随请求提交。接口返回结构化 JSON，而不是自由文本。
服务端会把消息按顺序封装为带发送者角色的聊天记录，按 `AI_CONTEXT_MAX_CHARS`
预算优先保留最近内容；最后一条消息可以是用户、助手或 Bot 消息。

### 群聊总结

```http
POST /api/v1/ai/features/summary
Authorization: Bearer <robochat-access-token>
X-AI-API-Key: sk-...
Content-Type: application/json
```

```json
{
  "conversation_id": "可选：提供时校验当前用户是群成员",
  "messages": [
    { "role": "user", "content": "客户端解密后的消息" },
    { "role": "assistant", "content": "另一条" },
    { "role": "bot", "content": "Bot 的最后一条回复" }
  ]
}
```

返回：

```json
{
  "summary": "一段式总结",
  "title": "简短标题",
  "key_points": ["要点1", "要点2"],
  "action_items": ["行动项1"]
}
```

### 待办提取

```http
POST /api/v1/ai/features/todos
Authorization: Bearer <robochat-access-token>
X-AI-API-Key: sk-...
```

请求体同总结接口，返回：

```json
{
  "todos": [
    { "content": "写周报", "assignee": "张三", "due": "周五", "priority": "high" }
  ]
}
```

模型输出若不符合目标 JSON，会返回 `AI_FEATURE_ERROR`，不会把非法文本透传给调用方。

## 会话内 AI Run

### 创建运行

```http
POST /api/v1/conversations/{conversation_id}/ai-runs
Authorization: Bearer <robochat-access-token>
X-AI-API-Key: sk-...
```

```json
{
  "provider": "openai-compatible",
  "model": "deepseek-chat",
  "system_prompt": "回答简洁",
  "messages": [
    { "role": "user", "content": "客户端解密后的历史消息" },
    { "role": "assistant", "content": "历史回复" },
    { "role": "user", "content": "当前问题" }
  ]
}
```

服务端对上下文按消息数和字符预算裁剪，并返回 `202 Accepted` 与 `run_id`。
API 不等待 Provider，实际执行由 `TaskQueue` + AI Worker 完成。

### 流与定稿

- 每个 Provider token：WS `message.delta`；
- Provider 完成：WS `ai.finalize_required`；
- 客户端把生成内容按当前会话成员加密后调用：

```http
POST /api/v1/ai/runs/{run_id}/finalize
```

```json
{
  "client_msg_id": "ai-...",
  "content": { "v": 2, "alg": "...", "body": {}, "keys": {} }
}
```

服务端只接受合法 `CipherEnvelope`，一次性分配会话 `seq` 并发布
`message.created` / `message.completed`。这避免服务端持有客户端私钥，同时保证正式消息仍符合 E2EE 边界。

### 查询、取消和重试

```text
GET  /api/v1/ai/runs/{run_id}
GET  /api/v1/conversations/{conversation_id}/ai-runs
POST /api/v1/ai/runs/{run_id}/cancel
POST /api/v1/ai/runs/{run_id}/retry
```

`cancel` 会停止 Provider 流；已产生的 partial 内容由客户端按中断消息定稿。
自动重试只针对首个 token 前或 Provider 判定为可重试的错误，最多
`AI_RUN_MAX_ATTEMPTS` 次。


## Bot 运行（M2-AI 为 M2-BOT 提供的接入能力）

用户运行与 Bot 运行共用同一套队列、Provider 抽象、状态机与重试逻辑，
区别只在「**主体**」与「**上下文/定稿来源**」：

| 维度 | 用户运行 | Bot 运行 |
| --- | --- | --- |
| `actor_type` | `user` | `bot` |
| `user_id` | 触发用户 | 可空（不依赖真实 User） |
| Provider 凭证 | 用户请求头 `X-AI-API-Key` | `BotSpec.api_key`（服务端 Bot 配置）；HTTP 内部入口可从 `X-AI-API-Key` 传入 |
| 上下文 | 客户端解密后传入 `messages` | 传入 `messages`，或由 Bot 加密适配器解密会话密文 |
| 定稿 | 客户端加密后 `POST /ai/runs/{id}/finalize` | 同上；有适配器时 Worker **服务端自动定稿** |
| 消息 sender | `system` + 内置 AI 主体 | `bot` + 真实 `bot_id` / `bot_name` |

### 创建 Bot 运行（内部入口）

```http
POST /api/v1/ai/bots/runs
X-Bot-Internal-Token: <AI_BOT_INTERNAL_TOKEN>
X-AI-API-Key: <Bot 的 provider 凭证，可省略（ollama）>
Content-Type: application/json

{
  "conversation_id": "…",
  "bot_id": "…",
  "bot_name": "客服小助手",
  "model": "deepseek-chat",
  "system_prompt": "你是群里的客服助手",
  "context_limit": 20,
  "tools": [
    {
      "type": "function",
      "function": {
        "name": "get_current_time",
        "description": "获取当前时间",
        "parameters": {
          "type": "object",
          "properties": {
            "timezone": { "type": "string", "description": "IANA 时区，例如 Asia/Shanghai" }
          },
          "additionalProperties": false
        }
      }
    }
  ]
}
```

- 未配置 `AI_BOT_INTERNAL_TOKEN` 时该入口返回 404（fail-closed），令牌错误返回 403；
- 默认要求 **Bot 是该会话的活跃成员**（`principal_type="bot"` 的成员行，由 M2-BOT 绑定）；
  否则返回 403——单靠内部令牌不足以阻止对任意会话发起 Bot 运行。
  仅在明确可信的部署里才可把 `AI_BOT_REQUIRE_CONVERSATION_MEMBERSHIP` 设为 false；
- 不传 `messages` 时，Worker 用 Bot 加密适配器从会话密文解出上下文；
- `tools` 非空时 Worker 走工具调用循环（非流式），执行完工具后仍按 Bot 流程加密定稿；
- M2-BOT 也可以直接调用 `AIRunService.start_bot(bot=BotSpec(...))`，避免凭证经过 HTTP。

### 服务端 E2EE 适配（`app/modules/ai/bot_crypto.py`）

```python
class BotCryptoPort(Protocol):
    async def decrypt_context(self, *, bot_id, conversation_id, items) -> list[AIRunMessage] | None: ...
    async def encrypt_reply(self, *, bot_id, conversation_id, plaintext) -> CipherEnvelope | None: ...
```

- 默认 `NullBotCrypto`：两个方法都返回 `None`，运行停在 `awaiting_finalize`，
  **完全走现有客户端定稿流程**；
- M2-BOT 用 `set_bot_crypto(CallbackBotCrypto(...))` 注入自己的密钥实现；
- 返回 `None`（含解密失败）时：上下文路径以 `BOT_CONTEXT_UNAVAILABLE` 结束运行，
  回复路径回退客户端定稿——服务端不会把密文当明文喂给模型，也不会伪造密文。

### 事件

- `message.delta`：`bot_id` 为真实 Bot（用户运行仍为内置 AI 主体）；
- `ai.finalize_required`：新增 `actor_type` / `bot_id` / `bot_name`；该事件只在服务端
  **没有**完成定稿时发出，收到即表示客户端（或 M2-BOT）必须自行加密定稿；
- `ai.finalized`：新增 `sender_type` / `sender_id` / `sender_display_name`，
  客户端据此渲染「Bot 发的消息」而不是「系统消息」。

## Bot 扩展（Plugins / Skills / MCP）

v1.1.5 起，Bot 除内置工具外还可挂载三类本地扩展，全部保存在现有 `Bot.params` 中，
**不新增表、不改变 Bot / AI Run 协议**：

- **Skills**：一段注入系统提示词的 Markdown 指令（`SKILL.md`）；
- **Plugins**：把 Skills、MCP Server 与附加提示词打包在一起的目录；
- **MCP Servers**：通过 Model Context Protocol 暴露的外部工具（stdio / Streamable HTTP / SSE）。

来源分两类：服务端目录（`server_*` 字段，管理员维护、始终可信）与客户端本地导入
（`local_*` 字段，随 Bot 配置保存）。

### 服务端目录约定

`BOT_EXTENSIONS_DIR` 默认 `extensions/`，相对服务进程 cwd 解析；目录不存在不报错，
`GET /api/v1/bots/extensions/catalog` 返回 `directory_exists=false`。

```text
<BOT_EXTENSIONS_DIR>/
├── skills/<name>/SKILL.md      # 也支持 skills/*.md
├── mcp.json                    # 独立 MCP 配置
├── mcp/*.json                  # 按文件拆分 MCP 配置
└── plugins/<dir>/plugin.json   # 同目录可带 skills/ 与 mcp.json
```

扫描结果在进程内缓存，**没有文件监听**；新增或修改文件后需调用
`POST /api/v1/bots/extensions/reload`（或重启进程）才会生效。

### `SKILL.md`

标准 YAML frontmatter + Markdown 正文：

```markdown
---
name: Code Review
id: code-review
description: 按团队规范审查代码
tags: [review, quality]
---

审查时先看边界条件，再检查错误处理与测试覆盖。
```

- frontmatter 支持 `name` / `id` / `description` / `tags`（或 `triggers`，两者等价）；
- `id` 缺省时由 `name` 或目录名 / 文件名归一化生成，非法字符替换为 `-`；
- 正文（Markdown）上限 **16,000 字符**，超出部分截断；
- `description` 缺省时取正文第一行非空文本。

### `plugin.json`

```json
{
  "id": "team-tools",
  "name": "团队工具包",
  "version": "1.0.0",
  "description": "团队内部约定的提示词与工具",
  "prompt_append": "回答时优先引用团队规范。",
  "recommended_tools": ["get_conversation_history"],
  "skills": [],
  "mcp_servers": []
}
```

| 字段 | 说明 |
| --- | --- |
| `id` / `name` / `version` | 插件标识、展示名与版本号 |
| `description` | 插件简介（≤512 字符） |
| `prompt_append` | 追加到系统提示词的说明（≤8,000 字符） |
| `skills` | 内联 Skill 列表；同目录 `skills/` 也会被扫描 |
| `mcp_servers` | 内联 MCP Server 列表（兼容 `mcpServers`）；同目录 `mcp.json` 也会被扫描 |
| `recommended_tools` | 推荐一并开启的内置工具名（兼容 `tools`） |

### `mcp.json`

兼容四种写法：`{"mcpServers": {...}}` 映射、`{"servers": [...]}` 数组、根节点数组，
以及带 `url` / `command` 的单对象。`transport`（兼容 `type`）取
`stdio` / `streamable_http` / `sse`，字段：

| 字段 | 适用传输 | 说明 |
| --- | --- | --- |
| `url` / `headers` | `streamable_http` / `sse` | 端点地址与附加请求头 |
| `command` / `args` / `env` / `cwd` | `stdio` | 可执行命令、参数、额外环境变量与工作目录 |
| `timeout_seconds` | 全部 | 单次调用超时，默认 15，范围 1–60，且不超过 `BOT_MCP_MAX_TIMEOUT_SECONDS` |
| `allowed_tools` | 全部 | 暴露给模型的工具名白名单（缺省为全部） |

### Bot 挂载

扩展挂载存在 `Bot.params["extensions"]`（JSONB），共六个字段：

| 字段 | 来源 | 上限 |
| --- | --- | --- |
| `server_plugins` | 服务端目录 Plugin ID | 32 |
| `server_skills` | 服务端目录 Skill ID | 64 |
| `server_mcp_servers` | 服务端目录 MCP Server ID | 32 |
| `local_plugins` | 客户端导入的插件包 | 16 |
| `local_skills` | 客户端导入的 Skills | 32 |
| `local_mcp_servers` | 客户端导入的 MCP Servers | 16 |

创建 / 更新 Bot 时由 `BotService._normalize_params` 按 `BotExtensionsConfig` 校验，
非法配置返回 422；只写 JSONB，无表结构变更。

### HTTP 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/v1/bots/extensions/catalog` | 服务端目录快照 + 内置工具目录 + 当前用户 stdio 权限 |
| `POST` | `/api/v1/bots/extensions/reload` | 强制重扫服务端扩展目录，返回最新快照 |
| `POST` | `/api/v1/bots/extensions/mcp/probe` | 探测单个 MCP Server；请求体传 `server_id`（服务端目录）或内联 `server` |

`probe` 即使连接或握手失败也返回 200，用 `ok=false` 与 `error` 表达失败；
只有 `server_id` 不存在返回 404，两者都不传返回 422。

### 运行期行为

每次 AI Run 开始时（`app/modules/ai/worker.py`）：

1. 读取 `Bot.params["extensions"]`，与服务端目录快照合并解析；
2. 启用的 Skills / Plugin 指令按顺序拼成附录并入 system prompt：附录本身上限
   **18,000 字符**，与既有 system prompt 合并后整体上限 **32,000 字符**；
3. Plugin 的 `recommended_tools` 并入本次运行的工具白名单；
4. 为每个 MCP Server 建立独立会话（`McpClientSession`），run 结束时统一关闭，
   **没有跨 run 复用**；
5. MCP 工具以 `mcp__<server>__<tool>` 命名注册，长度 ≤64 字符；单轮最多
   **64 个工具**（内置 + MCP）；
6. 有 MCP 工具时运行走**非流式** tool-run（`stream=false`），最终文本仍按 Bot 流程定稿；
7. 单个 Server 连接或列工具失败只记录告警并跳过，不影响其它 Server 与内置工具。

### 安全边界与已知限制

- stdio **不经过 shell**（`create_subprocess_exec`），命令只允许白名单内的可执行文件
  basename，命令与 `cwd` 均禁止 `..`，并拒绝 `;`、`|`、`&`、`$`、反引号等字符；
- 普通用户提交自定义 stdio 默认禁用（`BOT_MCP_ALLOW_USER_STDIO=false`）；超管与
  服务端目录配置始终允许，可用 `BOT_MCP_STDIO_ENABLED=false` 整体关闭；
- HTTP/SSE 默认允许访问本机 / 内网（`BOT_MCP_ALLOW_PRIVATE_URLS=true`），自托管方便，
  但公网部署存在 SSRF 面，建议关闭；
- 没有并发上限：同一 Bot 的多个 run 会各自拉起 MCP 会话 / 子进程，需自行控制调用频率；
- 目录扫描无文件监听，修改后需 `/reload`（或重启进程）；`/reload` 与 `/probe`
  只要求登录，**任意登录用户都可调用**（会触发扫描或对外连接，部署时注意）；
- stdio 子进程继承服务端环境变量（再叠加 `env`），不要把敏感配置暴露给不可信的
  MCP 命令。

## Worker

默认在 API 进程内运行。设置 `AI_WORKER_ENABLED=false` 后可独立启动：

```bash
uv run --directory apps/server python -m app.ai_worker
```

Worker 从 `ai_runs` 表原子认领 `queued` 运行。运行上下文和用户 SK 使用
AES-256-GCM 临时加密，成功、取消或超时进入终态后清空；失败记录保留加密输入以支持人工重试。
独立 Worker 通过 Redis Pub/Sub 把 `message.delta`、`ai.finalize_required` 和失败事件转回
API 进程的实时总线；未配置 Redis 时应使用默认内联 Worker。

Bot 运行在流式结束后会尝试服务端自动定稿：`get_bot_crypto().encrypt_reply()` 返回
信封时直接写消息并发布 `ai.finalized`（可用 `AI_BOT_AUTO_FINALIZE=false` 关闭），
否则回退到 `ai.finalize_required` + 客户端定稿。
