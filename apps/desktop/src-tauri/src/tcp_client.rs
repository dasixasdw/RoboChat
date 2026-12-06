//! 自定义 TCP 传输（B 路线）。
//!
//! 协议与服务端 `app/modules/realtime/frame.py` 完全一致：
//! `[len:u32 BE][flags:u8][body]`，flags bit0 表示 body 是 zlib 压缩的 JSON。
//!
//! 职责边界：Rust 只做「字节流 ↔ JSON 帧」与连接生命周期；重连、鉴权、
//! 心跳、状态机全部由前端 `ChatSocket` 负责（与 WebSocket 路径共用）。
//!
//! 前端通过 `tcp_connect` / `tcp_send` / `tcp_close` 调用，接收事件：
//! - `tcp://open`：TCP 已连接（前端随后发 auth 帧）
//! - `tcp://frame`：一帧 JSON 文本
//! - `tcp://close`：连接断开（前端据此重连）

use std::io::{Read, Write};

use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::mpsc;

const HEADER_SIZE: usize = 5;
const FLAG_COMPRESSED: u8 = 0x01;
const MAX_FRAME_BYTES: usize = 2 * 1024 * 1024;
const COMPRESS_MIN_BYTES: usize = 1024;

/// 把前端传入的地址规范化为 `host:port`（允许 `tcp://` 前缀）。
fn normalize_addr(url: &str) -> Result<String, String> {
    let addr = url
        .trim()
        .strip_prefix("tcp://")
        .unwrap_or(url.trim())
        .trim_end_matches('/');
    if addr.is_empty() || !addr.contains(':') {
        return Err(format!("非法 TCP 地址: {url}"));
    }
    Ok(addr.to_string())
}

fn encode_frame(payload: &Value) -> Result<Vec<u8>, String> {
    let raw = serde_json::to_vec(payload).map_err(|error| format!("JSON 序列化失败: {error}"))?;
    if raw.len() > MAX_FRAME_BYTES {
        return Err("帧负载超过上限".to_string());
    }

    let (flags, body) = if raw.len() >= COMPRESS_MIN_BYTES {
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder
            .write_all(&raw)
            .map_err(|error| format!("zlib 压缩失败: {error}"))?;
        let compressed = encoder
            .finish()
            .map_err(|error| format!("zlib 压缩失败: {error}"))?;
        if compressed.len() < raw.len() {
            (FLAG_COMPRESSED, compressed)
        } else {
            (0, raw)
        }
    } else {
        (0, raw)
    };

    let mut frame = Vec::with_capacity(HEADER_SIZE + body.len());
    frame.extend_from_slice(&(body.len() as u32).to_be_bytes());
    frame.push(flags);
    frame.extend_from_slice(&body);
    Ok(frame)
}

fn decode_body(body: &[u8], flags: u8) -> Result<Value, String> {
    if flags & !FLAG_COMPRESSED != 0 {
        return Err(format!("未知的帧 flags: {flags}"));
    }
    if body.len() > MAX_FRAME_BYTES {
        return Err("帧负载超过上限".to_string());
    }

    let raw = if flags & FLAG_COMPRESSED != 0 {
        let mut out = Vec::new();
        ZlibDecoder::new(body)
            .take(MAX_FRAME_BYTES as u64 + 1)
            .read_to_end(&mut out)
            .map_err(|error| format!("zlib 解压失败: {error}"))?;
        if out.len() > MAX_FRAME_BYTES {
            return Err("解压后帧负载超过上限".to_string());
        }
        out
    } else {
        body.to_vec()
    };

    serde_json::from_slice(&raw).map_err(|error| format!("帧不是合法 JSON: {error}"))
}

async fn read_frame(reader: &mut tokio::net::tcp::OwnedReadHalf) -> Result<Value, String> {
    let mut header = [0u8; HEADER_SIZE];
    reader
        .read_exact(&mut header)
        .await
        .map_err(|error| format!("读取帧头失败: {error}"))?;
    let length = u32::from_be_bytes([header[0], header[1], header[2], header[3]]) as usize;
    let flags = header[4];
    if length > MAX_FRAME_BYTES {
        return Err("帧长度超过上限".to_string());
    }
    let mut body = vec![0u8; length];
    reader
        .read_exact(&mut body)
        .await
        .map_err(|error| format!("读取帧体失败: {error}"))?;
    decode_body(&body, flags)
}

struct ConnectionHandle {
    tx: mpsc::UnboundedSender<String>,
    task: tauri::async_runtime::JoinHandle<()>,
}

/// 进程内单连接状态；新连接会先关闭旧连接。
#[derive(Default)]
pub struct TcpState {
    inner: std::sync::Mutex<Option<ConnectionHandle>>,
}

#[tauri::command]
pub async fn tcp_connect(
    app: AppHandle,
    state: State<'_, TcpState>,
    url: String,
) -> Result<(), String> {
    let addr = normalize_addr(&url)?;

    if let Some(previous) = state.inner.lock().unwrap().take() {
        previous.task.abort();
    }

    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let event_app = app.clone();
    let task = tauri::async_runtime::spawn(async move {
        let stream = match TcpStream::connect(&addr).await {
            Ok(stream) => stream,
            Err(error) => {
                let _ = event_app.emit("tcp://close", format!("连接失败: {error}"));
                return;
            }
        };
        let (mut reader, mut writer) = stream.into_split();
        let _ = event_app.emit("tcp://open", ());

        let writer_task = tauri::async_runtime::spawn(async move {
            while let Some(text) = rx.recv().await {
                let value: Value = match serde_json::from_str(&text) {
                    Ok(value) => value,
                    Err(error) => {
                        eprintln!("[RoboChat] tcp_send 载荷不是 JSON: {error}");
                        continue;
                    }
                };
                let frame = match encode_frame(&value) {
                    Ok(frame) => frame,
                    Err(error) => {
                        eprintln!("[RoboChat] TCP 帧编码失败: {error}");
                        continue;
                    }
                };
                if writer.write_all(&frame).await.is_err() {
                    break;
                }
                let _ = writer.flush().await;
            }
            let _ = writer.shutdown().await;
        });

        loop {
            match read_frame(&mut reader).await {
                Ok(value) => {
                    let _ = event_app.emit("tcp://frame", value.to_string());
                }
                Err(error) => {
                    let _ = event_app.emit("tcp://close", error);
                    break;
                }
            }
        }
        writer_task.abort();
    });

    *state.inner.lock().unwrap() = Some(ConnectionHandle { tx, task });
    Ok(())
}

#[tauri::command]
pub async fn tcp_send(state: State<'_, TcpState>, payload: String) -> Result<(), String> {
    let guard = state.inner.lock().unwrap();
    let handle = guard.as_ref().ok_or_else(|| "TCP 未连接".to_string())?;
    handle
        .tx
        .send(payload)
        .map_err(|_| "TCP 连接已关闭".to_string())
}

#[tauri::command]
pub async fn tcp_close(state: State<'_, TcpState>) -> Result<(), String> {
    if let Some(handle) = state.inner.lock().unwrap().take() {
        handle.task.abort();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn frame_roundtrip_plain() {
        let payload = json!({"type": "ping", "id": "p1"});
        let frame = encode_frame(&payload).expect("encode");
        assert_eq!(
            u32::from_be_bytes([frame[0], frame[1], frame[2], frame[3]]) as usize,
            frame.len() - HEADER_SIZE
        );
        assert_eq!(frame[4], 0);
        assert_eq!(
            decode_body(&frame[HEADER_SIZE..], frame[4]).expect("decode"),
            payload
        );
    }

    #[test]
    fn large_payload_is_compressed() {
        let payload = json!({"type": "ping", "data": {"blob": "abcd".repeat(4000)}});
        let frame = encode_frame(&payload).expect("encode");
        assert_eq!(frame[4] & FLAG_COMPRESSED, FLAG_COMPRESSED);
        assert!(frame.len() < 4000);
        assert_eq!(
            decode_body(&frame[HEADER_SIZE..], frame[4]).expect("decode"),
            payload
        );
    }

    #[test]
    fn rejects_unknown_flags() {
        assert!(decode_body(b"{}", 0x02).is_err());
    }

    #[test]
    fn rejects_bad_json() {
        assert!(decode_body(b"not-json", 0).is_err());
    }

    #[test]
    fn normalize_addr_accepts_prefix() {
        assert_eq!(
            normalize_addr("tcp://1.2.3.4:8001").unwrap(),
            "1.2.3.4:8001"
        );
        assert_eq!(normalize_addr("1.2.3.4:8001/").unwrap(), "1.2.3.4:8001");
        assert!(normalize_addr("1.2.3.4").is_err());
    }
}
