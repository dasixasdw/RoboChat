//! Tauri 应用入口（Rust 壳层）。
//!
//! 职责保持最小：窗口创建 + 启动阶段的健壮性处理。
//! 后续的托盘、通知、自动更新、本地 SQL 等通过官方插件接入
//! （见 docs/architecture.md §7.4 平台适配层）。
//!
//! 启动健壮性（实测问题后补）：
//! 1. **单实例保护**：同一 WebView2 用户数据目录只允许一个实例，第二个实例会以
//!    `WebView2 error 0x800700AA（资源在使用中）` 静默崩溃。这里用命名互斥量提前
//!    拦截并提示用户（创建前先 SetLastError(0)，避免误判）。
//! 2. **启动失败可见**：GUI 程序没有控制台，初始化失败时用户只看到"点了没反应"。
//!    catch panic 后弹窗 + 写日志到 `%LOCALAPPDATA%\RoboChat\startup-error.log`。
//! 3. **`--reset-webview-data` 修复参数**：删除 `%LOCALAPPDATA%\com.robochat.desktop`
//!    下的 WebView2 用户数据后重新启动，用于修复数据目录损坏/权限错乱导致的
//!    "只有管理员能启动"或 `0x800700AA` 问题。
//! 4. **管理员启动自愈**：若某次以管理员权限启动（常见于 MSI 安装后勾选"运行"、
//!    右键"以管理员身份运行"），WebView2 数据目录会归管理员所有，之后普通权限
//!    启动会失败。启动时检测到管理员令牌会先把数据目录 ACL 重置为继承当前用户，
//!    从根上避免"只有管理员能启动"的循环。

mod secure_store;
mod tcp_client;
mod tls_ca;

#[cfg(windows)]
mod windows_support {
    use std::ffi::{c_void, OsStr};
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::process::CommandExt;
    use std::path::Path;

    type Handle = *mut c_void;
    const ERROR_ALREADY_EXISTS: u32 = 183;
    const MB_OK: u32 = 0x0000_0000;
    const MB_ICONERROR: u32 = 0x0000_0010;
    const MB_ICONINFORMATION: u32 = 0x0000_0040;
    const TOKEN_QUERY: u32 = 0x0008;
    const TOKEN_ELEVATION_CLASS: u32 = 20;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    #[repr(C)]
    struct TokenElevation {
        token_is_elevated: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(
            lp_mutex_attributes: *const c_void,
            initial_owner: i32,
            name: *const u16,
        ) -> Handle;
        fn GetLastError() -> u32;
        fn SetLastError(error_code: u32);
        fn CloseHandle(handle: Handle) -> i32;
        fn GetCurrentProcess() -> Handle;
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn OpenProcessToken(process: Handle, desired_access: u32, token: *mut Handle) -> i32;
        fn GetTokenInformation(
            token: Handle,
            token_information_class: u32,
            token_information: *mut c_void,
            token_information_length: u32,
            return_length: *mut u32,
        ) -> i32;
    }

    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: Handle, text: *const u16, caption: *const u16, u_type: u32) -> i32;
    }

    fn to_wide(text: &str) -> Vec<u16> {
        OsStr::new(text)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    /// 命名互斥量的 RAII 守卫：进程存活期间持有，退出自动释放。
    pub struct SingleInstanceGuard(Handle);

    impl Drop for SingleInstanceGuard {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }

    /// 尝试获取单实例锁；`None` 表示已有实例在运行（或互斥量创建失败）。
    ///
    /// 注意：必须先 `SetLastError(0)`，否则线程上残留的旧错误码可能导致误判
    /// "已有实例"（曾出现过启动直接退出、无任何窗口的问题）。
    pub fn acquire_single_instance() -> Result<SingleInstanceGuard, u32> {
        let name = to_wide("Local\\RoboChat_SingleInstance");
        unsafe {
            SetLastError(0);
        }
        let handle = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
        if handle.is_null() {
            return Err(unsafe { GetLastError() });
        }
        let last_error = unsafe { GetLastError() };
        if last_error == ERROR_ALREADY_EXISTS {
            unsafe {
                CloseHandle(handle);
            }
            Err(ERROR_ALREADY_EXISTS)
        } else {
            Ok(SingleInstanceGuard(handle))
        }
    }

    pub fn show_error(message: &str) {
        let text = to_wide(message);
        let caption = to_wide("RoboChat 启动失败");
        unsafe {
            MessageBoxW(
                std::ptr::null_mut(),
                text.as_ptr(),
                caption.as_ptr(),
                MB_OK | MB_ICONERROR,
            );
        }
    }

    pub fn show_info(message: &str) {
        let text = to_wide(message);
        let caption = to_wide("RoboChat");
        unsafe {
            MessageBoxW(
                std::ptr::null_mut(),
                text.as_ptr(),
                caption.as_ptr(),
                MB_OK | MB_ICONINFORMATION,
            );
        }
    }

    /// 当前进程是否以管理员权限运行（读取 TokenElevation）。
    pub fn is_process_elevated() -> bool {
        unsafe {
            let mut token: Handle = std::ptr::null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
                return false;
            }
            let mut elevation = TokenElevation {
                token_is_elevated: 0,
            };
            let mut returned: u32 = 0;
            let ok = GetTokenInformation(
                token,
                TOKEN_ELEVATION_CLASS,
                (&mut elevation as *mut TokenElevation).cast::<c_void>(),
                std::mem::size_of::<TokenElevation>() as u32,
                &mut returned,
            );
            CloseHandle(token);
            ok != 0 && elevation.token_is_elevated != 0
        }
    }

    /// 重置 WebView2 用户数据目录的 ACL：恢复继承（当前用户获得完全控制）并设置所有者。
    ///
    /// 仅在管理员令牌下调用（普通权限无法修改他人拥有的目录 ACL）。
    /// 安全防护：拒绝重解析点/符号链接，硬编码 System32\icacls.exe 绝对路径并传 /L 防 Junction 提权。
    pub fn heal_webview_data_permissions(dir: &Path) -> Result<String, String> {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

        let meta = std::fs::symlink_metadata(dir)
            .map_err(|error| format!("无法检查目标目录属性: {error}"))?;
        if meta.file_type().is_symlink() || (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return Err("拒绝修复符号链接或 NTFS Junction 目录的权限".to_string());
        }

        let user = match std::env::var("USERDOMAIN") {
            Ok(domain) if !domain.is_empty() => {
                format!("{domain}\\{}", std::env::var("USERNAME").unwrap_or_default())
            }
            _ => std::env::var("USERNAME").unwrap_or_default(),
        };
        if user.is_empty() {
            return Err("无法确定当前用户名".to_string());
        }

        // 1) 恢复为继承父目录 ACL：加 /L 避免跟随子目录内的符号链接/Junction
        let reset = run_icacls(&[
            dir.as_os_str(),
            OsStr::new("/reset"),
            OsStr::new("/T"),
            OsStr::new("/C"),
            OsStr::new("/L"),
            OsStr::new("/Q"),
        ])?;
        // 2) 把所有者改为当前用户，同样加 /L 防止 Junction 提权
        let owner = run_icacls(&[
            dir.as_os_str(),
            OsStr::new("/setowner"),
            OsStr::new(&user),
            OsStr::new("/T"),
            OsStr::new("/C"),
            OsStr::new("/L"),
            OsStr::new("/Q"),
        ])?;

        Ok(format!("reset: {reset}; setowner: {owner}"))
    }

    fn system32_exe(name: &str) -> std::path::PathBuf {
        let root = std::env::var_os("SystemRoot")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::PathBuf::from(r"C:\Windows"));
        root.join("System32").join(name)
    }

    fn run_icacls(args: &[&OsStr]) -> Result<String, String> {
        let output = std::process::Command::new(system32_exe("icacls.exe"))
            .args(args)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|error| format!("无法执行 icacls: {error}"))?;
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if output.status.success() {
            Ok(if stdout.is_empty() { "ok".to_string() } else { stdout })
        } else {
            Err(format!(
                "icacls 失败（{}）：{}",
                output.status,
                String::from_utf8_lossy(&output.stderr).trim()
            ))
        }
    }
}

/// WebView2 用户数据目录（与 tauri.conf.json 的 identifier 对应）。
fn webview_data_dir() -> Option<std::path::PathBuf> {
    std::env::var_os("LOCALAPPDATA")
        .map(std::path::PathBuf::from)
        .map(|base| base.join("com.robochat.desktop"))
}

/// 启动失败时把原因写入日志文件（GUI 无控制台时唯一可留存的证据）。
///
/// 依次尝试 `%LOCALAPPDATA%\\RoboChat`、`%TEMP%\\RoboChat`，返回实际写入路径
/// 或失败原因，便于在错误弹窗里告诉用户去哪里看日志。
fn write_startup_log(message: &str) -> String {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Some(base) = std::env::var_os("LOCALAPPDATA") {
        candidates.push(std::path::PathBuf::from(base).join("RoboChat"));
    }
    candidates.push(std::env::temp_dir().join("RoboChat"));

    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let content = format!("[{timestamp}] {message}\n");

    let mut last_error = String::from("未知错误");
    for dir in candidates {
        let path = dir.join("startup-error.log");
        if let Err(error) = std::fs::create_dir_all(&dir) {
            last_error = format!("创建目录 {} 失败: {error}", dir.display());
            continue;
        }
        match std::fs::write(&path, &content) {
            Ok(()) => return path.display().to_string(),
            Err(error) => last_error = format!("写入 {} 失败: {error}", path.display()),
        }
    }
    format!("日志写入失败（{last_error}）")
}

/// 启动失败时的提示：把管理员启动导致的数据目录权限问题放到显眼位置。
fn report_startup_failure(message: &str) {
    let hint = [
        "常见原因：",
        "1) 已有另一个 RoboChat 实例在运行（同一 WebView2 数据目录只允许一个实例）；",
        "2) 上次异常退出残留了 WebView2 进程（任务管理器结束 RoboChat / msedgewebview2 后重试）；",
        "3) 之前用管理员权限启动过，导致 WebView2 数据目录归管理员所有（管理员运行 scripts/fix-webview-permission.ps1，或删除 %LOCALAPPDATA%\\com.robochat.desktop 后普通权限启动）；",
        "4) WebView2 Runtime 异常（在「应用和功能」中修复/重装 Microsoft Edge WebView2 Runtime）。",
    ]
    .join("\n");
    let log_location = write_startup_log(message);
    let full = format!("{message}\n\n{hint}\n\n日志：{log_location}");
    eprintln!("{full}");
    #[cfg(windows)]
    windows_support::show_error(&full);
}

/// 管理员权限启动时自愈：把 WebView2 数据目录 ACL 恢复为当前用户所有。
///
/// 背景：若第一次启动是管理员令牌（MSI 安装后勾选"运行"、右键"以管理员身份运行"），
/// `%LOCALAPPDATA%\com.robochat.desktop` 会归管理员所有；之后普通权限启动无法写入，
/// 表现为"只有管理员能启动"。此处在创建 WebView2 之前修复目录权限。
#[cfg(windows)]
fn handle_elevated_startup() {
    if !windows_support::is_process_elevated() {
        return;
    }
    eprintln!("[RoboChat] 检测到以管理员权限启动");
    let Some(dir) = webview_data_dir() else {
        return;
    };
    let _ = std::fs::create_dir_all(&dir);
    match windows_support::heal_webview_data_permissions(&dir) {
        Ok(detail) => {
            eprintln!("[RoboChat] WebView2 数据目录权限已修复: {detail}");
            windows_support::show_info(
                "检测到 RoboChat 以「管理员权限」启动。\n\n\
                 已自动把 WebView2 数据目录权限恢复为当前用户，避免之后普通权限无法启动。\n\n\
                 建议：关闭 RoboChat 后，用普通双击启动；日常不要以管理员身份运行。",
            );
        }
        Err(error) => {
            eprintln!("[RoboChat] WebView2 数据目录权限修复失败: {error}");
            windows_support::show_error(&format!(
                "检测到 RoboChat 以「管理员权限」启动，但自动修复 WebView2 数据目录权限失败：\n{error}\n\n\
                 请以管理员运行仓库脚本 scripts/fix-webview-permission.ps1，\n\
                 或手动删除以下目录后用普通权限启动：\n{}",
                dir.display()
            ));
        }
    }
}

/// 处理 `--reset-webview-data`：删除 WebView2 用户数据目录（不影响服务端数据）。
fn reset_webview_data_if_requested() -> bool {
    let requested = std::env::args().any(|arg| arg == "--reset-webview-data");
    if !requested {
        return false;
    }
    let Some(dir) = webview_data_dir() else {
        eprintln!("[RoboChat] 无法确定 LOCALAPPDATA，跳过 WebView2 数据重置");
        return true;
    };
    match std::fs::remove_dir_all(&dir) {
        Ok(()) => eprintln!("[RoboChat] 已重置 WebView2 数据目录: {}", dir.display()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            eprintln!("[RoboChat] WebView2 数据目录无需重置（不存在）: {}", dir.display());
        }
        Err(error) => {
            eprintln!(
                "[RoboChat] 重置 WebView2 数据目录失败: {} -> {error}",
                dir.display()
            );
            #[cfg(windows)]
            windows_support::show_error(&format!(
                "重置 WebView2 数据目录失败：\n{}\n{error}\n\n请先结束所有 RoboChat / msedgewebview2 进程，或手动删除该目录后重试。",
                dir.display()
            ));
        }
    }
    true
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 安装包/卸载器静默调用：处理内置 CA 后直接退出（不建窗口）
    if let Some(flag) = std::env::args().nth(1) {
        match flag.as_str() {
            "--install-ca" => match tls_ca::install_ca() {
                Ok(()) => std::process::exit(0),
                Err(error) => {
                    eprintln!("[RoboChat] install-ca failed: {error}");
                    std::process::exit(1);
                }
            },
            "--uninstall-ca" => match tls_ca::remove_ca() {
                Ok(()) => std::process::exit(0),
                Err(error) => {
                    eprintln!("[RoboChat] uninstall-ca failed: {error}");
                    std::process::exit(1);
                }
            },
            _ => {}
        }
    }

    // 0) 修复参数：重置 WebView2 用户数据（解决数据/权限错乱导致的启动失败）
    if reset_webview_data_if_requested() {
        // 重置后继续正常启动
    }

    // 0.5) 管理员启动自愈：避免 WebView2 数据目录被管理员独占后普通权限无法启动
    #[cfg(windows)]
    handle_elevated_startup();

    // 1) 单实例保护：已安装版与便携版共用同一 WebView2 数据目录，同时启动必崩。
    //    guard 必须绑定在 run() 作用域内、存活到进程结束。
    #[cfg(windows)]
    let instance_guard = windows_support::acquire_single_instance();

    #[cfg(windows)]
    if let Err(error_code) = instance_guard {
        let message = "RoboChat 已经在运行。\n\n请切换到已有窗口。\n如果看不到窗口：请在任务管理器中结束 RoboChat / msedgewebview2 进程后重试。";
        eprintln!("[RoboChat] 单实例检测: 已有实例（错误码 {error_code}）");
        windows_support::show_info(message);
        return;
    }

    // 1.5) 自签 HTTPS：把内置 CA 装进当前用户根证书存储（WebView2 才会信任 API）
    tls_ca::ensure_ca_installed();

    // 2) catch panic：Tauri/WebView2 初始化失败时弹窗提示并写日志
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        tauri::Builder::default()
            // M3-NOTIFY-2：桌面系统通知（WebView2 不实现 Web Notification API）
            .plugin(tauri_plugin_notification::init())
            .manage(tcp_client::TcpState::default())
            .invoke_handler(tauri::generate_handler![
                tcp_client::tcp_connect,
                tcp_client::tcp_send,
                tcp_client::tcp_close,
                secure_store::secure_storage_available,
                secure_store::secure_storage_get,
                secure_store::secure_storage_set,
                secure_store::secure_storage_remove,
                secure_store::secure_storage_clear,
            ])
            .run(tauri::generate_context!())
    }));

    match result {
        Ok(Ok(())) => {}
        Ok(Err(error)) => report_startup_failure(&format!("应用启动失败：{error}")),
        Err(payload) => {
            let detail = payload
                .downcast_ref::<String>()
                .cloned()
                .or_else(|| payload.downcast_ref::<&str>().map(|text| (*text).to_string()))
                .unwrap_or_else(|| "未知 panic".to_string());
            report_startup_failure(&format!("应用启动失败：{detail}"));
        }
    }
}

