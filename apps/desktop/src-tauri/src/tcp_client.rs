//! 自定义 TCP 传输（B 路线）。
//!
//! 协议与服务端 `app/modules/realtime/frame.py` 完全一致：
//! `[len:u32 BE][flags:u8][body]`，flags bit0 表示 body 是 zlib 压缩的 JSON。
//!
//! TLS 由随包分发的 Go 小代理（`robochat-tcp-tls`）负责：
//! 本机明文 `<->` Rust 帧编解码，代理 `<->` 服务器 8443 走 TLS 1.3
//! （优先 X25519MLKEM768，回退 X25519）。这样 Rust 侧不依赖 aws-lc/OpenSSL，
//! Windows 构建稳定；CA 通过代理内置，不依赖系统证书库。

use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use serde_json::Value;
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::process::Command;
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

/// 查找随包分发的 Go TLS 代理：
/// 1) `ROBOCHAT_TCP_TLS_BIN` 环境变量（开发/测试覆盖）
/// 2) 安装包资源目录 `binaries/robochat-tcp-tls.exe`
/// 3) 开发态 `src-tauri/binaries/robochat-tcp-tls.exe`
fn resolve_sidecar(app: &AppHandle) -> Result<PathBuf, String> {
    // 仅 debug 构建允许通过环境变量覆盖 sidecar 路径，防止 Release 版可执行文件劫持
    #[cfg(debug_assertions)]
    if let Ok(path) = std::env::var("ROBOCHAT_TCP_TLS_BIN") {
        let path = PathBuf::from(path);
        if path.exists() {
            return Ok(path);
        }
    }
    if let Ok(resource) = app
        .path()
        .resolve("binaries/robochat-tcp-tls.exe", BaseDirectory::Resource)
    {
        if resource.exists() {
            return Ok(resource);
        }
    }
    #[cfg(debug_assertions)]
    {
        let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join("robochat-tcp-tls.exe");
        if dev.exists() {
            return Ok(dev);
        }
    }
    Err("找不到 robochat-tcp-tls 代理（请先运行 scripts/build-tcp-tls.ps1）".to_string())
}

/// 启动客户端 TLS 代理，返回本机明文端口（child 需存活到连接结束）。
async fn start_sidecar(
    app: &AppHandle,
    server: &str,
) -> Result<(u16, tokio::process::Child), String> {
    let path = resolve_sidecar(app)?;
    let mut command = Command::new(&path);
    command
        .arg("--server")
        .arg(server)
        .stdout(Stdio::piped())
        // 父进程退出时管道关闭，Go 端读 stdin EOF 后自行退出（防止孤儿进程）
        .stdin(Stdio::piped())
        // 不继承 stderr：否则 Windows 上 Go 控制台程序会弹/带出黑框
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        // CREATE_NO_WINDOW：即使 sidecar 是控制台子系统，也不创建控制台窗口
        command.creation_flags(0x0800_0000);
    }
    let mut child = command
        .spawn()
        .map_err(|error| format!("启动 TCP TLS 代理失败: {error}"))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "TCP TLS 代理没有 stdout".to_string())?;
    let mut lines = BufReader::new(stdout).lines();
    let line = tokio::time::timeout(Duration::from_secs(5), lines.next_line())
        .await
        .map_err(|_| "TCP TLS 代理启动超时".to_string())?
        .map_err(|error| format!("读取代理端口失败: {error}"))?
        .ok_or_else(|| "TCP TLS 代理未输出端口".to_string())?;

    let port = line
        .strip_prefix("PORT=")
        .ok_or_else(|| format!("TCP TLS 代理输出非法: {line}"))?
        .trim()
        .parse::<u16>()
        .map_err(|_| format!("TCP TLS 代理端口非法: {line}"))?;
    Ok((port, child))
}

fn is_loopback_addr(addr: &str) -> bool {
    let host = addr
        .rsplit_once(':')
        .map(|(h, _)| h.trim_matches(|c| c == '[' || c == ']'))
        .unwrap_or(addr);
    matches!(host, "127.0.0.1" | "localhost" | "::1")
}

struct AbortOnDrop(tauri::async_runtime::JoinHandle<()>);
impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

struct ConnectionHandle {
    id: u64,
    tx: mpsc::Sender<String>,
    task: tauri::async_runtime::JoinHandle<()>,
}

/// 进程内单连接状态；新连接会先关闭旧连接与旧代理进程。
pub struct TcpState {
    inner: std::sync::Mutex<Option<ConnectionHandle>>,
    active_id: std::sync::Arc<std::sync::atomic::AtomicU64>,
}

impl Default for TcpState {
    fn default() -> Self {
        Self {
            inner: std::sync::Mutex::new(None),
            active_id: std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0)),
        }
    }
}

#[tauri::command]
pub async fn tcp_connect(
    app: AppHandle,
    state: State<'_, TcpState>,
    url: String,
    tls: Option<bool>,
) -> Result<(), String> {
    let addr = normalize_addr(&url)?;
    // 非本机地址强制启用 TLS，防止 XSS 通过 tls=false 发起明文内网 SSRF
    let use_tls = if is_loopback_addr(&addr) {
        tls.unwrap_or(true)
    } else {
        true
    };

    let conn_id = state
        .active_id
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst)
        + 1;
    let active_id = std::sync::Arc::clone(&state.active_id);

    if let Some(previous) = state
        .inner
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
    {
        previous.task.abort();
    }

    let (tx, mut rx) = mpsc::channel::<String>(256);
    let event_app = app.clone();
    let task = tauri::async_runtime::spawn(async move {
        let is_current = || active_id.load(std::sync::atomic::Ordering::SeqCst) == conn_id;

        // TLS 模式：先拉起本机代理，再连它的明文端口。
        let (connect_addr, _proxy) = if use_tls {
            match start_sidecar(&event_app, &addr).await {
                Ok((port, child)) => (format!("127.0.0.1:{port}"), Some(child)),
                Err(error) => {
                    if is_current() {
                        let _ = event_app.emit("tcp://close", error);
                    }
                    return;
                }
            }
        } else {
            (addr.clone(), None)
        };

        let stream = match tokio::time::timeout(
            Duration::from_secs(10),
            TcpStream::connect(&connect_addr),
        )
        .await
        {
            Ok(Ok(stream)) => stream,
            Ok(Err(error)) => {
                if is_current() {
                    let _ = event_app.emit("tcp://close", format!("连接失败: {error}"));
                }
                return;
            }
            Err(_) => {
                if is_current() {
                    let _ = event_app.emit("tcp://close", "TCP 连接超时".to_string());
                }
                return;
            }
        };
        let (mut reader, mut writer) = stream.into_split();
        if is_current() {
            let _ = event_app.emit("tcp://open", ());
        }

        let _writer_guard = AbortOnDrop(tauri::async_runtime::spawn(async move {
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
        }));

        loop {
            match read_frame(&mut reader).await {
                Ok(value) => {
                    if !is_current() {
                        break;
                    }
                    let _ = event_app.emit("tcp://frame", value.to_string());
                }
                Err(error) => {
                    if is_current() {
                        let _ = event_app.emit("tcp://close", error);
                    }
                    break;
                }
            }
        }
        // _writer_guard 和 _proxy 在此自动 drop：终止 writer_task 与 Go 代理进程。
    });

    *state.inner.lock().unwrap_or_else(|e| e.into_inner()) = Some(ConnectionHandle {
        id: conn_id,
        tx,
        task,
    });
    Ok(())
}

#[tauri::command]
pub async fn tcp_send(state: State<'_, TcpState>, payload: String) -> Result<(), String> {
    let tx = {
        let guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
        let handle = guard.as_ref().ok_or_else(|| "TCP 未连接".to_string())?;
        let _ = handle.id;
        handle.tx.clone()
    };
    tx.try_send(payload).map_err(|err| match err {
        mpsc::error::TrySendError::Full(_) => "TCP 发送缓冲区已满".to_string(),
        mpsc::error::TrySendError::Closed(_) => "TCP 连接已关闭".to_string(),
    })
}

#[tauri::command]
pub async fn tcp_close(state: State<'_, TcpState>) -> Result<(), String> {
    state
        .active_id
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    if let Some(handle) = state
        .inner
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
    {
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
            normalize_addr("tcp://1.2.3.4:8443").unwrap(),
            "1.2.3.4:8443"
        );
        assert_eq!(normalize_addr("1.2.3.4:8443/").unwrap(), "1.2.3.4:8443");
        assert!(normalize_addr("1.2.3.4").is_err());
    }
}
