//! RoboChat 通信网关（Rust，**实验性原型**）
//!
//! ## 入口收敛（M1-RT-6 / ADR-0005）
//!
//! **正式唯一的 WebSocket 入口是 `apps/server` 的 `/ws`**（FastAPI realtime 模块）。
//! 本服务只是验证「独立通信层」可行性的实验性原型：
//! - 必须显式设置 `ROBOCHAT_GATEWAY_EXPERIMENTAL=1` 才能启动；
//! - 默认只监听 `127.0.0.1`（`GATEWAY_BIND` 可改，但不建议对外）；
//! - 不参与 Docker/Release/默认部署，**禁止在生产环境与 server `/ws` 同时对外暴露**。
//!
//! 分层边界（与 `docs/architecture.md` 的约定一致）：
//! - **本服务只负责通信层**：WebSocket 长连接、鉴权、心跳、在线表、按会话广播；
//! - **业务与数据库仍由 FastAPI 承担**：网关通过 REST 调 `apps/server`，不直接碰数据库；
//! - 这样服务端 REST 接口与测试无需改动，也不会出现两套数据模型。
//!
//! 协议：与 `apps/server/app/modules/realtime/schemas.py` 的 v1 信封保持一致
//! `{v,id,ts,type,reply_to?,data}`。
//! 已实现客户端事件：`auth` / `ping` / `message.send` / `message.read` / `typing.*`
//! 已实现服务端事件：`auth.ok` / `pong` / `message.ack` / `message.created` /
//! `receipt.read` / `typing` / `error`
//!
//! 环境变量：
//! - `ROBOCHAT_GATEWAY_EXPERIMENTAL=1`（**必填**；未设置时进程直接退出）
//! - `GATEWAY_BIND`（默认 `127.0.0.1`，实验模块不建议对外暴露）
//! - `GATEWAY_PORT`（默认 8001）
//! - `ROBOCHAT_API_BASE`（默认 http://127.0.0.1:8000）
//!
//! 注意：`message.send.data.content` 直接透传客户端的**端到端加密信封**给 REST，
//! 网关不解密、也不解析明文（与 E2EE 设计一致）。

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::sync::{mpsc, Mutex};
use tracing::{info, warn};
use uuid::Uuid;

/// 一个在线连接：连接序号 + 下行发送端
type Connection = (u64, mpsc::UnboundedSender<String>);

#[derive(Clone)]
struct AppState {
    api_base: String,
    http: reqwest::Client,
    /// user_id -> 该用户的在线连接（同一用户可多端）
    conns: Arc<Mutex<HashMap<String, Vec<Connection>>>>,
    next_id: Arc<AtomicU64>,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "robochat_gateway=info".into()),
        )
        .init();

    // M1-RT-6 / ADR-0005：实验性原型必须显式 opt-in，避免与 server 的 /ws 同时对外暴露。
    let experimental = std::env::var("ROBOCHAT_GATEWAY_EXPERIMENTAL")
        .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    if !experimental {
        eprintln!(
            "robochat-gateway 是实验性原型（M1-RT-6）：正式唯一的 WS 入口是 apps/server 的 /ws。\n\
             如确需运行本模块，请显式设置环境变量 ROBOCHAT_GATEWAY_EXPERIMENTAL=1。"
        );
        std::process::exit(2);
    }

    let bind = std::env::var("GATEWAY_BIND").unwrap_or_else(|_| "127.0.0.1".to_string());
    let port: u16 = std::env::var("GATEWAY_PORT")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(8001);
    let api_base =
        std::env::var("ROBOCHAT_API_BASE").unwrap_or_else(|_| "http://127.0.0.1:8000".to_string());

    let state = AppState {
        api_base: api_base.trim_end_matches('/').to_string(),
        http: reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()?,
        conns: Arc::new(Mutex::new(HashMap::new())),
        next_id: Arc::new(AtomicU64::new(1)),
    };

    let app = Router::new()
        .route("/healthz", get(healthz))
        .route("/ws", get(ws_handler))
        .with_state(state);

    let addr = format!("{bind}:{port}");
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    warn!(
        %addr,
        api_base = %api_base,
        "experimental gateway listening; production WS endpoint is apps/server /ws"
    );
    info!(%addr, api_base = %api_base, "gateway_listening");
    axum::serve(listener, app).await?;
    Ok(())
}

async fn healthz(State(state): State<AppState>) -> impl IntoResponse {
    let online: usize = state.conns.lock().await.values().map(|v| v.len()).sum();
    Json(json!({
        "status": "ok",
        "service": "robochat-gateway",
        "experimental": true,
        "canonical_ws_endpoint": "ws(s)://<server-host>/ws (apps/server realtime)",
        "version": env!("CARGO_PKG_VERSION"),
        "api_base": state.api_base,
        "connections": online,
    }))
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    Query(params): Query<HashMap<String, String>>,
    State(state): State<AppState>,
) -> impl IntoResponse {
    let token = params.get("token").cloned();
    ws.on_upgrade(move |socket| handle_socket(socket, state, token))
}

async fn handle_socket(socket: WebSocket, state: AppState, initial_token: Option<String>) {
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();

    // 下行泵：把广播消息写到 socket
    let pump = tokio::spawn(async move {
        while let Some(text) = rx.recv().await {
            if sink.send(Message::Text(text.into())).await.is_err() {
                break;
            }
        }
    });

    // ---------------------------------------------------------------- 鉴权
    let token = match initial_token {
        Some(value) if !value.is_empty() => value,
        _ => match wait_auth(&mut stream, &tx).await {
            Some(value) => value,
            None => {
                let _ = tx.send(error_frame("UNAUTHORIZED", "未在 5 秒内完成 auth", None));
                drop(tx);
                pump.abort();
                return;
            }
        },
    };

    let user = match fetch_me(&state, &token).await {
        Ok(value) => value,
        Err(message) => {
            let _ = tx.send(error_frame("UNAUTHORIZED", &message, None));
            drop(tx);
            pump.abort();
            return;
        }
    };
    let user_id = user
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    if user_id.is_empty() {
        let _ = tx.send(error_frame("UNAUTHORIZED", "令牌无对应用户", None));
        drop(tx);
        pump.abort();
        return;
    }

    let conn_id = state.next_id.fetch_add(1, Ordering::SeqCst);
    {
        let mut guard = state.conns.lock().await;
        guard
            .entry(user_id.clone())
            .or_default()
            .push((conn_id, tx.clone()));
    }
    // 先计算在线数再打日志：避免把 MutexGuard 跨 await 持有（tokio::spawn 要求 Future: Send）
    let online = state.conns.lock().await.len();
    info!(%user_id, conn_id, online, "connection_open");

    let _ = tx.send(envelope(
        "auth.ok",
        None,
        json!({
            "user_id": user_id,
            "display_name": user.get("display_name").cloned().unwrap_or(Value::Null),
            "heartbeat_ms": 25_000,
        }),
    ));

    // ---------------------------------------------------------------- 帧循环
    while let Some(frame) = stream.next().await {
        let frame = match frame {
            Ok(value) => value,
            Err(_) => break,
        };
        let text = match frame {
            Message::Text(text) => text.to_string(),
            Message::Ping(payload) => {
                let _ = tx.send(envelope("pong", None, json!({"echo": payload.len()})));
                continue;
            }
            Message::Close(_) => break,
            _ => continue,
        };

        let value: Value = match serde_json::from_str(&text) {
            Ok(value) => value,
            Err(_) => {
                let _ = tx.send(error_frame("VALIDATION_ERROR", "帧不是合法 JSON", None));
                continue;
            }
        };

        let event_type = value.get("type").and_then(Value::as_str).unwrap_or("");
        let reply_id = value
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let reply_to = if reply_id.is_empty() {
            None
        } else {
            Some(reply_id.as_str())
        };

        match event_type {
            "ping" => {
                let nonce = value.pointer("/data/nonce").cloned().unwrap_or(Value::Null);
                let _ = tx.send(envelope("pong", reply_to, json!({ "nonce": nonce })));
            }
            "message.send" => {
                handle_message_send(&state, &tx, &token, &user_id, &value, reply_to).await;
            }
            "message.read" => {
                handle_message_read(&state, &token, &user_id, &value, reply_to).await;
            }
            "typing.start" | "typing.stop" => {
                forward_typing(&state, &token, &user_id, &value, event_type).await;
            }
            other => {
                let _ = tx.send(error_frame(
                    "NOT_IMPLEMENTED",
                    &format!("网关暂未实现事件：{other}"),
                    reply_to,
                ));
            }
        }
    }

    // ---------------------------------------------------------------- 清理
    {
        let mut guard = state.conns.lock().await;
        if let Some(list) = guard.get_mut(&user_id) {
            list.retain(|(id, _)| *id != conn_id);
            if list.is_empty() {
                guard.remove(&user_id);
            }
        }
    }
    drop(tx);
    pump.abort();
    info!(%user_id, conn_id, "connection_closed");
}

/// 等首个 `auth` 帧（5 秒超时）
async fn wait_auth(
    stream: &mut (impl StreamExt<Item = Result<Message, axum::Error>> + Unpin),
    _tx: &mpsc::UnboundedSender<String>,
) -> Option<String> {
    let next = tokio::time::timeout(Duration::from_secs(5), stream.next())
        .await
        .ok()??
        .ok()?;
    let text = match next {
        Message::Text(text) => text.to_string(),
        _ => return None,
    };
    let value: Value = serde_json::from_str(&text).ok()?;
    if value.get("type").and_then(Value::as_str) != Some("auth") {
        return None;
    }
    value
        .pointer("/data/token")
        .and_then(Value::as_str)
        .map(str::to_string)
}

async fn fetch_me(state: &AppState, token: &str) -> Result<Value, String> {
    let response = state
        .http
        .get(format!("{}/api/v1/me", state.api_base))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|err| format!("无法连接业务服务：{err}"))?;
    if !response.status().is_success() {
        return Err(format!("令牌校验失败：HTTP {}", response.status()));
    }
    response
        .json::<Value>()
        .await
        .map_err(|err| format!("解析用户信息失败：{err}"))
}

async fn handle_message_send(
    state: &AppState,
    tx: &mpsc::UnboundedSender<String>,
    token: &str,
    user_id: &str,
    value: &Value,
    reply_to: Option<&str>,
) {
    let conversation_id = value
        .pointer("/data/conversation_id")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let client_msg_id = value
        .pointer("/data/client_msg_id")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let content = value
        .pointer("/data/content")
        .cloned()
        .unwrap_or(Value::Null);

    if conversation_id.is_empty() || Uuid::parse_str(conversation_id).is_err() || content.is_null()
    {
        let _ = tx.send(error_frame(
            "VALIDATION_ERROR",
            "message.send 缺少合法的 conversation_id（UUID）或 content",
            reply_to,
        ));
        return;
    }

    let payload = json!({
        "client_msg_id": if client_msg_id.is_empty() { Value::Null } else { json!(client_msg_id) },
        "kind": "text",
        "content": content,
        "reply_to_message_id": value.pointer("/data/reply_to_message_id").cloned().unwrap_or(Value::Null),
    });

    let response = state
        .http
        .post(format!(
            "{}/api/v1/conversations/{conversation_id}/messages",
            state.api_base
        ))
        .bearer_auth(token)
        .json(&payload)
        .send()
        .await;

    let response = match response {
        Ok(value) => value,
        Err(err) => {
            let _ = tx.send(error_frame(
                "UPSTREAM_ERROR",
                &format!("业务服务不可达：{err}"),
                reply_to,
            ));
            return;
        }
    };

    let status = response.status();
    let body: Value = response.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        let code = body
            .get("code")
            .and_then(Value::as_str)
            .unwrap_or("UPSTREAM_ERROR")
            .to_string();
        let message = body
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("发送失败")
            .to_string();
        let _ = tx.send(error_frame(&code, &message, reply_to));
        return;
    }

    // 回执给发送者
    let _ = tx.send(envelope(
        "message.ack",
        reply_to,
        json!({
            "client_msg_id": client_msg_id,
            "message_id": body.get("id"),
            "seq": body.get("seq"),
            "conversation_id": conversation_id,
        }),
    ));

    // 广播给会话内其他在线成员
    let created = envelope(
        "message.created",
        None,
        json!({
            "id": body.get("id"),
            "conversation_id": conversation_id,
            "seq": body.get("seq"),
            "sender": { "type": "user", "id": user_id },
            "kind": "text",
            "content": body.get("content"),
            "client_msg_id": body.get("client_msg_id"),
            "created_at": body.get("created_at"),
        }),
    );

    let members = match fetch_members(state, token, conversation_id).await {
        Ok(list) => list,
        Err(_) => vec![user_id.to_string()],
    };
    let targets: Vec<String> = members.into_iter().filter(|id| id != user_id).collect();
    let _ = broadcast(&state.conns, &targets, created, None).await;
}

async fn handle_message_read(
    state: &AppState,
    token: &str,
    user_id: &str,
    value: &Value,
    reply_to: Option<&str>,
) {
    let conversation_id = value
        .pointer("/data/conversation_id")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let last_read_seq = value
        .pointer("/data/last_read_seq")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    if conversation_id.is_empty() || Uuid::parse_str(conversation_id).is_err() {
        return;
    }

    // 已读游标必须由 REST 落库（复用 conversations 模块的「只前进」逻辑）
    let persisted = state
        .http
        .post(format!(
            "{}/api/v1/conversations/{conversation_id}/read",
            state.api_base
        ))
        .bearer_auth(token)
        .json(&json!({ "seq": last_read_seq }))
        .send()
        .await;
    match persisted {
        Ok(response) if response.status().is_success() => {}
        Ok(response) => {
            warn!(
                %conversation_id,
                status = %response.status(),
                "read_cursor_persist_failed"
            );
            return;
        }
        Err(err) => {
            warn!(%conversation_id, error = %err, "read_cursor_persist_failed");
            return;
        }
    }

    let receipt = envelope(
        "receipt.read",
        reply_to,
        json!({
            "conversation_id": conversation_id,
            "user_id": user_id,
            "last_read_seq": last_read_seq,
        }),
    );
    // 广播范围：会话内其他成员（不能全服广播，避免跨会话泄露）
    let members = fetch_members(state, token, conversation_id)
        .await
        .unwrap_or_else(|_| vec![user_id.to_string()]);
    let targets: Vec<String> = members.into_iter().filter(|id| id != user_id).collect();
    let _ = broadcast(&state.conns, &targets, receipt, Some(user_id)).await;
}

async fn forward_typing(
    state: &AppState,
    token: &str,
    user_id: &str,
    value: &Value,
    event_type: &str,
) {
    let conversation_id = value
        .pointer("/data/conversation_id")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if conversation_id.is_empty() || Uuid::parse_str(conversation_id).is_err() {
        return;
    }
    let payload = envelope(
        "typing",
        None,
        json!({
            "conversation_id": conversation_id,
            "user_id": user_id,
            "state": if event_type == "typing.start" { "start" } else { "stop" },
        }),
    );
    // 只发给会话内其他成员（不能全服广播）
    let members = fetch_members(state, token, conversation_id)
        .await
        .unwrap_or_else(|_| vec![user_id.to_string()]);
    let targets: Vec<String> = members.into_iter().filter(|id| id != user_id).collect();
    let _ = broadcast(&state.conns, &targets, payload, Some(user_id)).await;
}

async fn fetch_members(
    state: &AppState,
    token: &str,
    conversation_id: &str,
) -> Result<Vec<String>, String> {
    if Uuid::parse_str(conversation_id).is_err() {
        return Err("invalid conversation_id".to_string());
    }
    let response = state
        .http
        .get(format!(
            "{}/api/v1/conversations/{conversation_id}/members",
            state.api_base
        ))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|err| err.to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }
    let members: Value = response.json().await.map_err(|err| err.to_string())?;
    Ok(members
        .as_array()
        .map(|list| {
            list.iter()
                .filter(|item| item.get("left_at").map_or(true, Value::is_null))
                .filter_map(|item| item.get("principal_id").and_then(Value::as_str))
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default())
}

/// 向指定用户的所有在线连接推送；`skip` 用于排除发起者
async fn broadcast(
    conns: &Arc<Mutex<HashMap<String, Vec<Connection>>>>,
    targets: &[String],
    payload: String,
    skip_user: Option<&str>,
) -> usize {
    let guard = conns.lock().await;
    let mut delivered = 0;
    for user_id in targets {
        if skip_user == Some(user_id.as_str()) {
            continue;
        }
        if let Some(list) = guard.get(user_id) {
            for (_, sender) in list {
                if sender.send(payload.clone()).is_ok() {
                    delivered += 1;
                }
            }
        }
    }
    delivered
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_millis())
        .unwrap_or(0)
}

fn envelope(event_type: &str, reply_to: Option<&str>, data: Value) -> String {
    json!({
        "v": 1,
        "id": uuid::Uuid::new_v4().to_string(),
        "ts": now_ms() as u64,
        "type": event_type,
        "reply_to": reply_to,
        "data": data,
    })
    .to_string()
}

fn error_frame(code: &str, message: &str, reply_to: Option<&str>) -> String {
    envelope(
        "error",
        reply_to,
        json!({ "code": code, "message": message, "retryable": false }),
    )
}
