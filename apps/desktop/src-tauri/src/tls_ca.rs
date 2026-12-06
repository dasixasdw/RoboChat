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
///
/// 安全加固：始终只使用编译期 `include_bytes!` 内嵌的 CA 字节，绝不信任用户可写安装目录的外部文件；
/// 并硬编码 `%SystemRoot%\System32\certutil.exe` 绝对路径防止 PATH 劫持。
#[cfg(windows)]
pub fn install_ca() -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let path = temp_ca_path();
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|error| format!("创建临时 CA 失败: {error}"))?;
    std::io::Write::write_all(&mut file, include_bytes!("../certs/ca.crt"))
        .map_err(|error| format!("写入临时 CA 失败: {error}"))?;
    drop(file);

    let output = std::process::Command::new(certutil_exe())
        .args(["-user", "-addstore", "-f", "Root"])
        .arg(&path)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|error| format!("执行 certutil 失败: {error}"))?;
    let _ = std::fs::remove_file(&path);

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
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let der = pem_to_der(include_bytes!("../certs/ca.crt"))?;
    let hash: [u8; 20] = Sha1::digest(&der).into();
    let hex: String = hash.iter().map(|byte| format!("{byte:02x}")).collect();

    let output = std::process::Command::new(certutil_exe())
        .args(["-user", "-delstore", "Root", &hex])
        .creation_flags(CREATE_NO_WINDOW)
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

#[cfg(windows)]
fn certutil_exe() -> PathBuf {
    let root = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    root.join("System32").join("certutil.exe")
}

#[cfg(windows)]
fn temp_ca_path() -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    std::env::temp_dir().join(format!("robochat-ca-{}-{nanos}.crt", std::process::id()))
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
