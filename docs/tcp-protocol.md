# 自定义 TCP Socket 传输协议（B 路线）

桌面客户端（Tauri）不再使用 WebSocket，而是通过自定义的 TCP 帧协议连接服务端。
本协议与 WebSocket 路径**复用同一套业务事件**（`docs/protocol.md` 的 v1 信封），
只替换传输层。

## 1. 为什么自定义 TCP

| 维度 | WebSocket（旧） | 自定义 TCP（新） |
|---|---|---|
| 建连 | HTTP Upgrade + 双向掩码 | 直接 TCP，无 Upgrade |
| 帧头 | 2~14 字节 + 客户端掩码 4 字节 | 固定 **5 字节**（`len:u32 + flags:u8`） |
| 掩码 | 客户端每帧异或 | 无 |
| 粘包/半包 | 库内部处理 | 自研读循环/缓冲区显式处理 |
| 大帧 | 不压缩 | ≥1 KiB 自动 zlib（服务端/客户端都实现） |
| 传输实现 | 浏览器内置 WebSocket | Rust `tokio::net::TcpStream` + 前端 IPC |

同一份事件 JSON，TCP 路径每帧少 4 字节掩码与掩码计算，且没有 HTTP Upgrade；
大消息（长文/历史批量事件）会压缩后再发。

## 2. 帧格式

网络字节序（大端），单帧结构：

```
+---------+---------+-------------------+
| len:u32 | flags:u8| body (len bytes)  |
+---------+---------+-------------------+
```

- `len`：body 字节数，不含 5 字节头；上限 `TCP_MAX_FRAME_BYTES`（默认 2 MiB）。
- `flags`：
  - `0x00`：body 是 UTF-8 JSON 明文；
  - `0x01`：body 是 **zlib 压缩**的 UTF-8 JSON；
  - 其它位保留，收到未知 flags 直接断开。
- `body`：JSON object，与 WebSocket 事件信封完全一致：
  ```json
  {"v":1,"id":"...","ts":1733500000000,"type":"message.send","data":{...}}
  ```
- 压缩策略：JSON ≥ `TCP_COMPRESS_MIN_BYTES`（默认 1024）且压缩后更小时才压缩，
  小事件保持明文，避免反效果。

## 3. 连接生命周期

```
TCP connect
   │
   ├─ 客户端 5s 内发送 {"type":"auth","data":{"token":"<access token>"}}
   ├─ 服务端校验 JWT + 登录会话 → {"type":"auth.ok","data":{"user":...}}
   ├─ 之后与 WebSocket 完全相同的事件路由（message.send / message.read /
   │  typing.* / ping / ai.cancel / ai.retry …）
   └─ 断开：服务端注销连接；同一用户最后一条连接断开才置离线
```

- **鉴权失败**：服务端回 `error` 后关闭连接（前端停止自动重连并提示）。
- **心跳**：前端 `ChatSocket` 每 25s 发 `ping`，服务端回 `pong`（与 WS 相同）。
- **重连**：Rust 只负责单次连接；前端 `ChatSocket` 负责指数退避重连与重新鉴权。
- **在线状态/多端**：TCP 连接与 WS 连接注册在同一个 `ConnectionManager`，
  因此 TCP 与 WS 客户端可以互相收发消息、共享在线状态与单用户连接上限。

## 4. 服务端实现

| 文件 | 职责 |
|---|---|
| `apps/server/app/modules/realtime/frame.py` | 帧编解码、压缩、`FrameBuffer` 半包/粘包 |
| `apps/server/app/modules/realtime/tcp.py` | `asyncio.start_server`、`TcpTransport` |
| `apps/server/app/modules/realtime/transport.py` | 传输抽象（WS/TCP 共用会话循环） |
| `apps/server/app/modules/realtime/gateway.py` | `run_transport_session`：鉴权/路由/限流/广播 |

配置项（环境变量同名大写）：

| 配置 | 默认 | 说明 |
|---|---|---|
| `TCP_ENABLED` | `true` | 是否启用 TCP 网关 |
| `TCP_HOST` | `0.0.0.0` | 监听地址（容器内） |
| `TCP_PORT` | `8001` | 监听端口 |
| `TCP_MAX_FRAME_BYTES` | `2097152` | 单帧上限（解压后同样校验） |
| `TCP_COMPRESS_MIN_BYTES` | `1024` | 压缩阈值（0=禁用） |
| `TCP_COMPRESS_LEVEL` | `6` | zlib 级别 |

## 5. 客户端实现

| 文件 | 职责 |
|---|---|
| `apps/desktop/src-tauri/src/tcp_client.rs` | `TcpStream`、帧编解码、`tcp_connect/tcp_send/tcp_close` 命令 |
| `apps/desktop/src/features/chat/connection/tcpSocket.ts` | 把 Tauri 命令/事件适配为 `WebSocketLike` |
| `packages/client-core/src/socket.ts` | 连接状态机（鉴权/心跳/重连），两条传输共用 |

前端选择逻辑：Tauri 壳内使用 TCP（`VITE_TCP_URL` 或由 API 主机 + 8001 推导），
浏览器/测试环境继续使用 WebSocket。

客户端事件：

| 事件 | 方向 | 说明 |
|---|---|---|
| `tcp://open` | Rust → 前端 | TCP 已建立，前端发 `auth` |
| `tcp://frame` | Rust → 前端 | 一帧 JSON 文本 |
| `tcp://close` | Rust → 前端 | 连接断开（触发重连） |
| `tcp_connect` | 前端 → Rust | `{ url: "host:port" }` |
| `tcp_send` | 前端 → Rust | `{ payload: "<json string>" }` |
| `tcp_close` | 前端 → Rust | 主动关闭 |

## 6. 部署

`deploy/compose.prod.yml` 已把 8001 映射到宿主机（默认沿用 `BIND_ADDR`），
并透传 `TCP_ENABLED/TCP_PORT`：

```yaml
ports:
  - "${BIND_ADDR:-127.0.0.1}:8000:8000"
  - "${TCP_BIND_ADDR:-${BIND_ADDR:-127.0.0.1}}:8001:8001"
environment:
  TCP_ENABLED: ${TCP_ENABLED:-true}
  TCP_PORT: ${TCP_PORT:-8001}
```

外网访问需要：

1. 云安全组放行 TCP 8001；
2. `BIND_ADDR`/`TCP_BIND_ADDR` 不是 `127.0.0.1`（当前部署为 `0.0.0.0`）；
3. 客户端构建时设置 `VITE_TCP_URL=1.12.238.52:8001`（默认会由
   `VITE_API_BASE_URL` 的主机 + 8001 自动推导）。

> 注意：TCP 传输目前是明文（与 HTTP 部署一致），JWT 与消息内容会经过网络。
> 生产建议后续加 TLS 终端（如 stunnel / Caddy layer4）或在应用层加 TLS。

## 7. TLS（8443，X25519MLKEM768）

外部不再直连 8001，而是连 `tcp-tls` 服务（`deploy/tcp-tls`）：

```
桌面 Rust/前端 ──明文──> 本机 Go 代理 ──TLS 1.3──> 服务器 8443 ──明文内网──> server:8001
```

- 服务器：Go `crypto/tls`，`MinVersion=TLS1.3`，`CurvePreferences=[X25519MLKEM768, X25519]`；
- 客户端：随包分发 Go 代理（`apps/desktop/sidecar/tcp-tls`），内置 CA（`certs/ca.crt`），
  同样优先 `X25519MLKEM768`，不支持时回退 X25519；
- 证书：自签 CA + 服务器证书（SAN 含 IP/域名），见 `deploy/Caddyfile.tls` 与 `scripts/gen_tls.py`；
- HTTP/WS 也由 Caddy 用同一张证书提供 HTTPS（Caddy ≥2.10 默认支持 PQ 混合组）。

安全说明：TLS 终止在服务器，**不替代 E2EE**；消息内容仍由客户端逐接收者信封加密。

## 8. 测试

- `apps/server/tests/unit/test_tcp_frame.py`：帧编解码、压缩、半包/粘包、超长帧、压缩炸弹。
- `apps/server/tests/integration/test_tcp_transport.py`：TCP 鉴权、粘包、压缩帧、ping/pong、
  消息回执与广播、鉴权失败/超长帧断开。
- `apps/desktop/src-tauri/src/tcp_client.rs` 内嵌 Rust 编解码测试。
- `apps/desktop/src/features/chat/connection/tcpSocket.test.ts`：Tauri 事件 ↔ `WebSocketLike` 映射。
