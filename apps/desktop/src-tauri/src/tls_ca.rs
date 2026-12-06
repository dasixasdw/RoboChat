//! 把内置自签 CA 安装到 Windows「当前用户 → 受信任的根证书颁发机构」。
//!
//! 为什么需要：客户端 API 走 `https://1.12.238.52`（自签证书），WebView2 只认
//! Windows 证书存储；把 CA 装进 CurrentUser Root 后，WebView2 才会信任该 HTTPS。
//! TCP 的 TLS 由 Go sidecar 校验内置 CA，不依赖系统存储。
//!
//! 只写 CurrentUser（无需管理员），失败不阻塞启动（TCP 仍可用）。

#[cfg(windows)]
pub fn ensure_ca_installed() {
    match install() {
        Ok(()) => eprintln!("[RoboChat] 自签 CA 已安装到当前用户根证书存储"),
        Err(error) => eprintln!("[RoboChat] 安装自签 CA 失败（HTTPS API 可能不可用）: {error}"),
    }
}

#[cfg(not(windows))]
pub fn ensure_ca_installed() {}

#[cfg(windows)]
fn install() -> Result<(), String> {
    use std::ffi::c_void;

    use windows_sys::Win32::Security::Cryptography::{
        CertAddCertificateContextToStore, CertCloseStore, CertCreateCertificateContext,
        CertFreeCertificateContext, CertOpenStore, CERT_STORE_ADD_REPLACE_EXISTING,
        CERT_STORE_PROV_SYSTEM_W, CERT_SYSTEM_STORE_CURRENT_USER, PKCS_7_ASN_ENCODING,
        X509_ASN_ENCODING,
    };

    let der = pem_to_der(include_bytes!("../certs/ca.crt"))?;
    let store_name: Vec<u16> = "ROOT\0".encode_utf16().collect();

    unsafe {
        let store = CertOpenStore(
            CERT_STORE_PROV_SYSTEM_W,
            0,
            0,
            CERT_SYSTEM_STORE_CURRENT_USER,
            store_name.as_ptr().cast::<c_void>(),
        );
        if store.is_null() {
            return Err("CertOpenStore(ROOT) 失败".to_string());
        }

        let context = CertCreateCertificateContext(
            X509_ASN_ENCODING | PKCS_7_ASN_ENCODING,
            der.as_ptr(),
            der.len() as u32,
        );
        if context.is_null() {
            CertCloseStore(store, 0);
            return Err("CertCreateCertificateContext 失败".to_string());
        }

        let added = CertAddCertificateContextToStore(
            store,
            context,
            CERT_STORE_ADD_REPLACE_EXISTING,
            std::ptr::null_mut(),
        );
        CertFreeCertificateContext(context);
        CertCloseStore(store, 0);

        if added == 0 {
            Err("CertAddCertificateContextToStore 失败".to_string())
        } else {
            Ok(())
        }
    }
}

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
