//! 把内置自签 CA 安装到 Windows「当前用户 → 受信任的根证书颁发机构」。
//!
//! 为什么需要：客户端 API 走 `https://1.12.238.52`（自签证书），WebView2 只认
//! Windows 证书存储；把 CA 装进 CurrentUser Root 后，WebView2 才会信任该 HTTPS。
//! TCP 的 TLS 由 Go sidecar 校验内置 CA，不依赖系统存储。
//!
//! 实现方式：调用系统自带的 `certutil`（CurrentUser 存储，无需管理员）。
//! - 安装：`certutil -user -addstore -f Root <ca.crt>`
//! - 卸载：`certutil -user -delstore Root <SHA1>`
//!
//! 安装包 POSTINSTALL/PREUNINSTALL 通过 `RoboChat.exe --install-ca/--uninstall-ca`
//! 调用；应用启动时也会兜底安装一次（幂等）。

use std::path::PathBuf;

/// 安装内置 CA；已存在时覆盖（幂等）。
#[cfg(windows)]
pub fn install_ca() -> Result<(), String> {
    // 优先用随包分发的 CA 文件（安装包 resources），避免临时文件权限问题。
    let (path, temporary) = match ca_file_path() {
        Some(path) => (path, false),
        None => {
            let path = temp_ca_path();
            std::fs::write(&path, include_bytes!("../certs/ca.crt"))
                .map_err(|error| format!("写入临时 CA 失败: {error}"))?;
            (path, true)
        }
    };

    let output = std::process::Command::new("certutil")
        .args(["-user", "-addstore", "-f", "Root"])
        .arg(&path)
        .output()
        .map_err(|error| format!("执行 certutil 失败: {error}"))?;
    if temporary {
        let _ = std::fs::remove_file(&path);
    }

    if output.status.success() {
        Ok(())
    } else {
        Err(format!(
            "certutil -addstore 失败（exit {:?}）: {}",
            output.status.code(),
            String::from_utf8_lossy(&output.stderr).trim()
        ))
    }
}

/// 卸载内置 CA；存储中没有该证书时也视为成功（幂等）。
#[cfg(windows)]
pub fn remove_ca() -> Result<(), String> {
    use sha1::{Digest, Sha1};

    let der = pem_to_der(include_bytes!("../certs/ca.crt"))?;
    let hash: [u8; 20] = Sha1::digest(&der).into();
    let hex: String = hash.iter().map(|byte| format!("{byte:02x}")).collect();

    let output = std::process::Command::new("certutil")
        .args(["-user", "-delstore", "Root", &hex])
        .output()
        .map_err(|error| format!("执行 certutil 失败: {error}"))?;

    if output.status.success() || String::from_utf8_lossy(&output.stderr).contains("not found") {
        Ok(())
    } else {
        Ok(()) // 卸载不因为证书不存在而失败
    }
}

#[cfg(not(windows))]
pub fn install_ca() -> Result<(), String> {
    Ok(())
}

#[cfg(not(windows))]
pub fn remove_ca() -> Result<(), String> {
    Ok(())
}

/// 查找随包分发的 CA 文件：
/// 1) 安装目录 `resources/certs/ca.crt`（Tauri bundle.resources）
/// 2) 安装目录 `certs/ca.crt`
/// 3) 开发态 `src-tauri/certs/ca.crt`
#[cfg(windows)]
fn ca_file_path() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("resources").join("certs").join("ca.crt"));
            candidates.push(dir.join("certs").join("ca.crt"));
        }
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("certs")
            .join("ca.crt"),
    );
    candidates.into_iter().find(|path| path.exists())
}

#[cfg(windows)]
fn temp_ca_path() -> PathBuf {
    std::env::temp_dir().join(format!("robochat-ca-{}.crt", std::process::id()))
}

/// 启动兜底：失败只记日志，不阻塞应用（TCP 仍可用）。
#[cfg(windows)]
pub fn ensure_ca_installed() {
    match install_ca() {
        Ok(()) => eprintln!("[RoboChat] 自签 CA 已安装到当前用户根证书存储"),
        Err(error) => eprintln!("[RoboChat] 安装自签 CA 失败（HTTPS API 可能不可用）: {error}"),
    }
}

#[cfg(not(windows))]
pub fn ensure_ca_installed() {}

/// 从 PEM 提取第一个证书并 base64 解码为 DER。
#[cfg(windows)]
fn pem_to_der(pem: &[u8]) -> Result<Vec<u8>, String> {
    use base64::Engine;

    let text = std::str::from_utf8(pem).map_err(|error| format!("CA PEM 非法: {error}"))?;
    let mut base64 = String::new();
    let mut inside = false;
    for line in text.lines() {
        if line.contains("BEGIN CERTIFICATE") {
            inside = true;
            continue;
        }
        if line.contains("END CERTIFICATE") {
            break;
        }
        if inside {
            base64.push_str(line.trim());
        }
    }
    if base64.is_empty() {
        return Err("CA PEM 中没有证书".to_string());
    }
    base64::engine::general_purpose::STANDARD
        .decode(base64)
        .map_err(|error| format!("CA base64 解码失败: {error}"))
}
