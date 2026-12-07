# 构建与发布（How to Build）

> 目标：从源码得到**可安装的桌面软件**与**可运行/可部署的服务端**。
> 平台：Windows 10/11 x64（桌面端）；服务端可跑在 Windows/Linux/Docker。

---

## 0. 最终产物一览

| 产物 | 位置 | 说明 |
| --- | --- | --- |
| Windows 安装包（推荐） | `apps/desktop/src-tauri/target/release/bundle/nsis/*.exe` | NSIS 安装器，双击安装 |
| Windows 安装包（MSI） | `apps/desktop/src-tauri/target/release/bundle/msi/*.msi` | 适合企业分发/静默安装 |
| 免安装可执行文件 | `apps/desktop/src-tauri/target/release/robochat-desktop.exe` | 直接运行（仍需 WebView2） |
| 前端静态资源 | `apps/desktop/dist/` | 调试/排查用 |
| 服务端（源码运行） | `apps/server/` | `uv run uvicorn ...` |
| 服务端（源码/Docker 构建） | `docker build -f deploy/Dockerfile.server -t robochat-server .` | 在服务器上从源码构建 |

> ⚠️ 桌面端是「客户端」，需要能连上服务端才能登录聊天。本地体验时服务端跑在同一台机器即可
> （默认地址 `http://127.0.0.1:8000`）；给他人使用需把服务端部署到可访问的地址，并在构建时注入地址（见 §4）。

**构建状态**：Windows + MSVC 工具链可正常产出已签名 NSIS 安装包；安装包内置 WebView2 引导。
首次构建需编译 Rust 依赖（约 3–10 分钟，视机器与缓存而定）。

- 产物（示例）：`RoboChat_x.y.z_x64-setup.exe`（约 3.6 MB，含 WebView2 引导）、`robochat-desktop.exe`（约 8.6 MB）
- 签名验证：`Get-AuthenticodeSignature` → `Status = Valid`（自签名示例发布者为 `CN=RoboChat Dev, O=RoboChat`）
- 构建产物不入库；CI 通过 Artifacts 分发（见 §2）。
- 版本演进：单实例保护、启动失败日志（`%LOCALAPPDATA%\RoboChat\startup-error.log`）、`--reset-webview-data` 修复参数、
  代码签名流水线、安装器前置处理（WebView2 自动安装、关闭运行中实例、中文界面）、
  v0.1.5 起管理员权限启动时自动修复 WebView2 数据目录权限（避免"只有管理员能启动"循环）。

---

### 0.1 安装包类型、权限与安全提示

| 文件 | 安装方式 | 是否需要管理员 | 说明 |
| --- | --- | --- | --- |
| `RoboChat_x.y.z_x64-setup.exe`（NSIS） | 双击安装到当前用户 | ❌ 不需要 | 推荐；安装到 `%LOCALAPPDATA%\RoboChat` |
| `RoboChat_x.y.z_x64_en-US.msi`（MSI） | 双击安装（机器级） | ✅ 需要（UAC） | 适合企业分发/静默安装 |
| `robochat-desktop.exe`（便携） | 直接运行 | ❌ 不需要 | 免安装，适合快速验证 |

**关于"风险预警"（未签名）**：自构建产物没有代码签名证书，Windows 会显示
"Windows 已保护你的电脑 / 未知发布者"。这是未签名程序的标准提示，不代表程序有病毒：

- 本地运行：点 **更多信息 → 仍要运行**；
- 若被 Defender 隔离：从"保护历史记录"恢复并（可选）对该构建目录加排除；
- 正式对外分发：必须做**代码签名**（OV/EV 证书，或 Azure Trusted Signing），否则每位用户都会看到警告；
- 从浏览器/聊天工具下载得到的分发文件会带"网络来源标记（MOTW）"，SmartScreen 提示更严格；本地构建产物一般不带。

**启动失败排查**：v0.1.1 起启动失败会弹窗并写日志 `%LOCALAPPDATA%\RoboChat\startup-error.log`。
常见原因与处理：

1. 已有实例在运行（安装版 + 便携版同时开）→ 只保留一个，或结束残留进程；
2. 上次异常退出残留 `msedgewebview2` → 任务管理器结束 `RoboChat` / `msedgewebview2` 后重试；
3. **数据目录被高权限进程创建/占用（"只有管理员能启动"的典型原因）** → 管理员执行一次
   `scripts/fix-webview-permission.ps1`，之后**普通双击**启动；或执行
   `robochat-desktop.exe --reset-webview-data` 重置（普通权限即可，但需要目录归当前用户所有）；
4. WebView2 Runtime 异常 → 在"应用和功能"中修复/重装 Microsoft Edge WebView2 Runtime。

> **为什么"曾用管理员启动过"会坏**：WebView2 的用户数据目录随第一次启动创建，若第一次是管理员，
> 目录/锁文件归管理员所有；普通权限进程无法安全使用同一目录，WebView2 返回 `0x800700AA`（资源在使用中）
> 或 `拒绝访问 (os error 5)`。再次用管理员启动又复用/重建该目录，所以看起来"只有管理员能启动"。
> 修复 = 删除该目录 + 普通权限首次启动重建。**日常不要用管理员运行 RoboChat。**

---

### 0.2 代码签名（v0.1.3 起已内置）

**产物签名状态**（已验证）：主程序 exe 与 NSIS 安装包 `Get-AuthenticodeSignature` 均为 `Valid`。
构建时 Tauri 会签名 exe 与安装包；由于打包器会重新 patch 主程序，构建脚本在打包后自动对便携 exe **补签一次**。

**A. 开发/内测：自签名证书（免费）**

```powershell
# 1) 生成自签名代码签名证书，并导入 CurrentUser\Root + TrustedPublisher（不需要管理员）
pnpm sign:dev-cert
# 输出示例：SHA1 指纹 4D0FADAE2C8E9C2CE3492F69616A681ADF2B156F

# 2) 用该证书构建（脚本会自动生成 Tauri 签名配置并补签）
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -Sign -CertThumbprint <SHA1指纹>

# 3) 验证
pnpm verify:signatures
```

> 自签名证书只对**导入了该根证书的机器**有效。给其他人安装仍会提示"未知发布者"。

**B. 正式对外分发：购买代码签名证书（推荐 OV/EV 或 Azure Trusted Signing）**

- 购买/申请后得到 `.pfx`（含私钥）；
- 本地：导入 `Cert:\CurrentUser\My`，再用 `-Sign -CertThumbprint <SHA1>` 构建；
- CI：在 GitHub Secrets 配置
  `WINDOWS_CERT_PFX_BASE64`（pfx 的 base64）与 `WINDOWS_CERT_PFX_PASSWORD`，
  `release.yml` 会自动导入并签名；建议同时配置 `ROBOCHAT_TIMESTAMP_URL`（如 `http://timestamp.digicert.com`）做时间戳；
- **EV 证书 / Azure Trusted Signing** 才能较快建立 SmartScreen 信誉（OV 需要时间积累）。

**C. 手动补签/验证**

```powershell
# 验证当前构建产物
powershell -ExecutionPolicy Bypass -File scripts/sign-windows.ps1 -VerifyOnly
# 手动签名（证书在 CurrentUser\My）
powershell -ExecutionPolicy Bypass -File scripts/sign-windows.ps1 -Thumbprint <SHA1>
# PFX 文件签名
powershell -ExecutionPolicy Bypass -File scripts/sign-windows.ps1 -PfxPath .cache/signing/robochat-dev.pfx -PfxPassword <密码>
```

> 本地构建 MSI 若报 WiX/ICE 错误（Windows Installer 服务受限），可只用 NSIS：`-Bundles nsis`；
> CI（GitHub Actions windows-latest）可正常产出 MSI。

### 0.3 安装器前置要求（v0.1.3 起自动处理）

| 前置项 | 处理方式 | 用户需要做什么 |
| --- | --- | --- |
| WebView2 Runtime | 安装器内置 bootstrapper，缺失时自动下载安装（静默） | 无需手动安装（离线环境可用 `offlineInstaller` 模式） |
| 旧版本/运行中实例 | 安装/卸载前自动 `taskkill` RoboChat/msedgewebview2 | 无需手动关闭 |
| 管理员权限 | NSIS 当前用户安装（`installMode: currentUser`） | **不需要管理员**（MSI 需要） |
| VC++ 运行库 | Rust 静态链接 CRT（`bundleVCRuntime: false`） | 无需安装 VC++ Redistributable |
| 安装语言 | 中文/英文（跟随系统） | 无 |
| 用户数据 | 卸载默认保留 `%LOCALAPPDATA%` 数据 | 彻底清理需手动删除 |
| 启动失败恢复 | `robochat-desktop.exe --reset-webview-data`；v0.1.5+ 管理员启动时自动修复数据目录权限 | 仅异常时需要 |

相关文件：`apps/desktop/src-tauri/windows/installer-hooks.nsh`（NSIS 钩子）、
`apps/desktop/src-tauri/tauri.conf.json`（`webviewInstallMode` / `nsis.installerHooks` / `languages`）。

---

> **临时目录说明**：构建脚本与安装器均使用 Windows 标准临时目录（`%TEMP%` / `%TMP%`），
> 不依赖任何"局部 TEMP"或工作区目录。若构建时出现 `%TEMP%` 权限相关错误，
> 应检查/修复系统临时目录权限或改用 CI 构建，**不要**通过重定向 TEMP 规避。

## 1. 方案 A：本地一键构建（推荐）

### 1.1 环境要求

| 组件 | 版本要求 | 检查命令 | 获取方式 |
| --- | --- | --- | --- |
| Node.js | ≥ 22（建议 24 LTS） | `node --version` | https://nodejs.org/ |
| pnpm | 10.x | `pnpm --version` | `corepack enable` |
| Rust（MSVC 工具链） | 较新的 stable（Tauri 2 MSRV；本仓库验证为 1.100） | `rustup toolchain list` | https://rustup.rs/ |
| VS C++ 生成工具 + Windows SDK | VS 2019/2022/2026 Build Tools | `vswhere` | https://visualstudio.microsoft.com/downloads/ （勾选“使用 C++ 的桌面开发”） |
| WebView2 Runtime | Windows 10/11 通常内置 | 注册表/系统设置 | https://developer.microsoft.com/microsoft-edge/webview2/ |
| Python + uv（仅服务端） | Python 3.13（uv 管理）、uv 0.12+ | `uv --version` | https://docs.astral.sh/uv/ |

**首次准备 Rust MSVC 工具链**（Tauri Windows 构建必需）：

```powershell
rustup update stable
rustup toolchain install stable-x86_64-pc-windows-msvc --profile minimal
rustup component list --installed --toolchain stable-x86_64-pc-windows-msvc
```

> 若机器默认工具链是 `stable-x86_64-pc-windows-gnu`，不影响：构建脚本会把 `RUSTUP_TOOLCHAIN` 设为 MSVC；
> 手动构建时先执行 `$env:RUSTUP_TOOLCHAIN="stable-x86_64-pc-windows-msvc"` 再跑 `pnpm build:desktop`。

### 1.2 一键构建

在仓库根目录执行（Windows PowerShell 5.1+ / PowerShell 7）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1
```

脚本会：预检环境 → `pnpm install` → `pnpm --filter @robochat/desktop tauri build` → 打印安装包路径。

> 命令基于 Windows 自带 PowerShell 5.1；若已安装 PowerShell 7，可把 `powershell -ExecutionPolicy Bypass -File` 简写为 `pwsh`。

可选参数：

```powershell
# 跳过预检（CI/已确认环境）
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -SkipChecks

# 指定服务端地址（打包进客户端，给其他人用）
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -ApiBaseUrl "https://chat.example.com"

# 只构建 debug 版（不含安装包，本地调试用）
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -Debug
```

### 1.3 手动命令版（等价）

```powershell
# 1) 依赖
pnpm install
uv sync --directory apps/server        # 仅服务端需要

# 2) 构建前端（可先单独验证）
pnpm build:web

# 3) 构建 Tauri 安装包（未签名）
pnpm build:desktop

# 3b) 构建已签名安装包（先执行 pnpm sign:dev-cert 生成自签名证书）
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -Sign -CertThumbprint <SHA1指纹>

# 3c) 只构建 NSIS（本地 WiX/Windows Installer 受限时使用）
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -Bundles nsis

# 4) 查看产物
dir apps\desktop\src-tauri\target\release\bundle
```

> 首次构建需下载 crates.io 依赖并编译，通常 3–10 分钟；后续增量构建几十秒。
> NSIS/WiX 打包工具会在首次打包时自动下载（需要网络）。

### 1.4 服务端（本地运行）

```powershell
# 方式 1：开发模式（SQLite 零依赖，适合本地体验）
$env:DATABASE_URL="sqlite+aiosqlite:///./robochat-dev.db"
$env:AUTO_CREATE_TABLES="true"
pnpm dev:server

# 方式 2：正式模式（PostgreSQL + Redis）
pnpm dev:infra          # 需 Docker Desktop
Copy-Item apps/server/.env.example apps/server/.env
pnpm db:migrate
pnpm dev:server
```

**Bot 扩展目录**：`BOT_EXTENSIONS_DIR` 默认 `extensions`（相对服务进程 cwd，即 `apps/server/extensions`；
目录不存在也不报错），结构约定：

```text
extensions/
├── skills/<name>/SKILL.md
├── mcp.json
├── mcp/*.json
└── plugins/<dir>/plugin.json
```

修改目录内容后不会自动生效（**无文件监听**）：在桌面端 Bot 编辑页点「刷新服务端目录」，
或调用 `POST /api/v1/bots/extensions/reload`。

---

## 2. 方案 B：GitHub Actions 出包 + 发布 Releases（无需本地 Rust）

适合：本地没有 Rust/VS 环境，或希望发布产物可复现。

### 2.1 发布正式版本（推荐：tag 触发）

1. 按 §5 版本清单修改版本号并提交、推送 `main`；
2. 打 tag 并推送：

```powershell
git tag v1.0.0
git push origin v1.0.0
```

3. `.github/workflows/release.yml` 自动执行：

   - **Desktop（Windows）**：构建 MSI + NSIS 安装包，生成 `checksums.txt`；便携 exe 不再由 CI 发布，可本地 `pnpm build:desktop` 生成。
   - **Server（源代码）**：打包服务端源码 + 部署文件为 `robochat-server-src.tar.gz`（附 sha256）。
   - **Publish**：汇总产物，自动创建 **draft Release**（含 Release Notes），人工检查后点击 **Publish release** 即可对外发布。

4. 在 **Releases** 页面查看 `RoboChat v1.0.0`；draft 状态下仅维护者可见，确认无误后再发布。

> 代码签名可选：在仓库 Secrets 配置 `WINDOWS_CERT_PFX_BASE64` + `WINDOWS_CERT_PFX_PASSWORD`，
> release 工作流会自动导入证书并签名（细节见 §0.2）；未配置则构建未签名版本。

### 2.2 手动触发（不建 tag 的预构建）

**Actions → Release → Run workflow**：

- `tag` 留空：仅构建并上传 workflow **Artifacts**，不创建 Release；
- 填 `v1.0.0`：使用该 tag 的代码构建，并创建 draft Release。

### 2.3 产物清单

| 产物 | 来源 | 说明 |
| --- | --- | --- |
| `RoboChat_x.y.z_x64-setup.exe` | desktop-windows | NSIS 安装包（当前用户安装，免管理员） |
| `RoboChat_x.y.z_x64_en-US.msi` | desktop-windows | MSI 安装包（机器级安装，需 UAC） |
| `checksums.txt` | desktop-windows | 上述安装包的 SHA256 |
| （无便携 exe） | — | CI/Release 不再自动产出便携 exe；需要时本地 `pnpm build:desktop` 构建 |
| `robochat-server-src.tar.gz` + `.sha256` | server-source | 服务端源码包，在服务器上按 DEPLOY 文档构建 |
| `robochat-server.exe` + `.sha256` | server-portable | Windows 便携服务端（内置 SQLite 零依赖模式） |

工作流同时保留 Actions **Artifacts**（`robochat-desktop-windows` / `robochat-server-src` / `robochat-server-portable`），
便于不发布 Release 时临时下载。

### 2.4 客户端连接远程服务端（构建期配置）

桌面端在**构建时**读取 `VITE_API_BASE_URL`（及可选的 `VITE_WS_URL`），默认 `http://127.0.0.1:8000`：

```powershell
# 本地构建：指向远程服务端
$env:VITE_API_BASE_URL = "https://chat.example.com"
pnpm build:desktop

# 或使用一键脚本
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -ApiBaseUrl https://chat.example.com
```

- WS 地址默认自动推导：`https://...` → `wss://.../ws`（也可用 `VITE_WS_URL` 显式覆盖）；
- **CI 发布包**：在 GitHub 仓库 **Settings → Secrets and variables → Actions → Variables** 添加
  `VITE_API_BASE_URL`（例如 `https://chat.example.com`），Release 流水线构建安装包时会自动使用；
  留空则回退 `http://127.0.0.1:8000`；
- 修改服务端地址后需要**重新构建并分发客户端**（当前为构建期配置，暂无运行期修改入口）。

---

## 3. 服务端构建与部署

> 面向公网的**正式部署**（域名 + HTTPS + PostgreSQL + 备份/升级/安全基线）请直接看
> [DEPLOY.md](DEPLOY.md)；本章节偏构建与快速运行。

### 3.1 从源码运行（无 Docker）

Linux / macOS（bash）：

```bash
uv sync --directory apps/server
export DATABASE_URL="postgresql+asyncpg://user:pass@host:5432/robochat"
export JWT_SECRET="<至少 32 位随机字符串>"
export REDIS_URL="redis://host:6379/0"        # 可留空 = 单实例降级
export FILES_STORAGE_ROOT="/var/lib/robochat/storage"   # 必须是可写目录
uv run --directory apps/server alembic upgrade head
uv run --directory apps/server uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Windows（PowerShell）：

```powershell
uv sync --directory apps/server
$env:DATABASE_URL="postgresql+asyncpg://user:pass@host:5432/robochat"
$env:JWT_SECRET="<至少 32 位随机字符串>"
$env:REDIS_URL="redis://host:6379/0"     # 可留空 = 单实例降级
uv run --directory apps/server alembic upgrade head
uv run --directory apps/server uvicorn app.main:app --host 0.0.0.0 --port 8000
```

> 服务端在 Linux 上只用标准库与 `pathlib` 处理路径；启动时会自检 `FILES_STORAGE_ROOT`
> 是否可写（挂载卷权限不足会直接启动失败并给出提示），不会等到首次上传才报错。

开发体验可用零依赖脚本：Linux/macOS 执行 `bash scripts/dev-server-sqlite.sh`（等价于
Windows 的 `pnpm dev:server:sqlite`），自动使用 SQLite + 自动建表，无需 Docker。

### 3.2 Docker 镜像

```bash
docker build -f deploy/Dockerfile.server -t robochat-server:1.0.0 .
docker run --rm -p 8000:8000 \
  -v robochat_files:/data \
  -e DATABASE_URL="postgresql+asyncpg://user:pass@host:5432/robochat" \
  -e JWT_SECRET="<至少 32 位随机字符串>" \
  -e REDIS_URL="redis://host:6379/0" \
  robochat-server:1.0.0
```

- 镜像以非 root（uid/gid `10001`）运行；`/data` 是密文缓存目录（`FILES_STORAGE_ROOT=/data/storage`），
  **必须挂载持久卷**，否则重建容器会丢文件密文；
- 首次连新库需要执行迁移（在容器内或本地用同一 `DATABASE_URL`）：

```bash
docker run --rm -e DATABASE_URL="..." robochat-server:1.0.0 alembic upgrade head
# 或运行容器时加 -e AUTO_MIGRATE=true，让入口脚本启动前自动迁移
```

- 应用为单进程（事件总线与 WebSocket 连接在进程内），**不要加 `--workers`**。

### 3.3 单机生产编排（Postgres + Redis + 服务端）

```bash
cp deploy/.env.prod.example deploy/.env.prod          # Windows: Copy-Item deploy\.env.prod.example deploy\.env.prod
# 编辑 deploy/.env.prod：至少设置 POSTGRES_PASSWORD、JWT_SECRET
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod up -d --build
docker compose -f deploy/compose.prod.yml exec server alembic upgrade head
```

访问 `http://<服务器IP>:8000/healthz` 验证。文件密文保存在具名卷 `robochat_files_prod`（容器内 `/data/storage`），
`docker compose down` 不会删除；如用 bind mount，需要让 uid `10001` 有写权限（`sudo chown -R 10001:10001 <dir>`）。

**公网部署**：不要把 8000 端口直接暴露到公网；建议在前面加 TLS 反代（Caddy / Nginx），只开放 443，
并把桌面端 `VITE_API_BASE_URL` 指向 `https://<域名>`（WS 会自动使用 `wss://<域名>/ws`）。

Caddy 示例（自动申请 TLS 证书，并自动处理 WebSocket upgrade）：

```caddyfile
chat.example.com {
    reverse_proxy 127.0.0.1:8000
}
```

Nginx 需要为 `/ws` 单独配置 `proxy_http_version 1.1` 与 `Upgrade`/`Connection` 头；
云服务器安全组/防火墙只放行 80/443，PostgreSQL/Redis 端口不要对公网开放。

> 反代与容器不在同一个网络命名空间时，容器看到的来源 IP 是 Docker 网关而不是 `127.0.0.1`：
> 需要把 compose 里的 `FORWARDED_ALLOW_IPS` 改成反代实际来源 IP；确认 8000 未对公网开放后也可设为 `"*"`。

### 3.4 便携式服务端 exe（Windows，SQLite 零依赖）

适合本机/内网小规模体验，**不需要安装 Python 或 Docker**：

1. 从 Releases 下载 `robochat-server.exe`，或本地构建：
   `powershell -ExecutionPolicy Bypass -File scripts/build-server-portable.ps1`；
2. 放到任意目录，直接运行：

```powershell
.\robochat-server.exe
# 默认 http://127.0.0.1:8000，数据在 exe 同目录 robochat-server.db（首次自动建表）

# 自定义监听地址/端口/数据库位置
.\robochat-server.exe --host 0.0.0.0 --port 8000 --db D:\data\robochat.db
```

3. 也可用环境变量覆盖配置（`DATABASE_URL` / `JWT_SECRET` / `REDIS_URL` 等，同服务端配置）。

> ⚠️ 便携模式默认 SQLite + 开发 JWT 默认值，仅适合本机/内网测试；生产部署请使用
> PostgreSQL + Alembic（§3.1/§3.3）或 Docker 镜像（§3.2）。

### 3.5 Linux 裸机（systemd）

仓库提供 `deploy/systemd/` 下的 systemd 单元与 env 模板，完整步骤见
[`deploy/systemd/README.md`](../deploy/systemd/README.md)。要点：

- 专用系统用户 `robochat`，代码放 `/opt/robochat`；数据目录由 systemd
  `StateDirectory=robochat` 提供（`/var/lib/robochat`，自动授权）；
- 只监听 `127.0.0.1:8000`，由前置 Caddy/Nginx 终止 TLS 并反代；
- `FILES_STORAGE_ROOT=/var/lib/robochat/storage`，密文缓存随数据目录持久化；
- **单进程运行**：事件总线与 WebSocket 连接都在进程内，不要配置 systemd 多实例或 `uvicorn --workers`。

```bash
sudo cp deploy/systemd/robochat-server.service /etc/systemd/system/
sudo install -m 0600 deploy/systemd/server.env.example /etc/robochat/server.env
sudo systemctl daemon-reload
sudo systemctl enable --now robochat-server
```

---

## 4. 客户端连接哪里？

桌面端构建时通过 Vite 环境变量注入服务端地址：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `http://127.0.0.1:8000` | REST 地址 |
| `VITE_WS_URL` | 由 `VITE_API_BASE_URL` 推导（`ws(s)://.../ws`） | 可单独覆盖 |

在构建前设置（构建期注入，运行期不可改）：

```powershell
$env:VITE_API_BASE_URL="https://chat.example.com"
pnpm build:desktop
```

> 生产环境必须使用 `https/wss`（`http` 源在 Tauri 的 CSP 下允许，但公网部署应配 TLS 反代，见 `deploy/`）。

---

## 5. 版本号与发布检查清单

改动版本时需要同步 6 个版本文件（+ tag；后续可脚本化；v1.1.5 起根 `package.json` 也随发布更新）：

1. 根 `package.json` → `version`
2. `apps/desktop/package.json` → `version`
3. `apps/desktop/src-tauri/tauri.conf.json` → `version`
4. `apps/desktop/src-tauri/Cargo.toml` → `[package] version`（`Cargo.lock` 随之更新）
5. `apps/server/pyproject.toml` → `version`
6. `apps/server/app/core/config.py` → `app_version`
7. tag 名（如 `v1.1.5`，与服务端 `/healthz` 返回的 `version` 保持一致）

发布前：

```powershell
pnpm verify                 # lint + typecheck + test + 契约零漂移
node scripts/smoke.mjs      # 服务端起好后跑端到端冒烟（含 M1-SYNC 增量同步）
powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1
```

---

## 6. 常见问题（Troubleshooting）

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| SmartScreen 提示"Windows 已保护你的电脑/未知发布者" | 程序未做代码签名 | 点"更多信息 → 仍要运行"；正式分发需购买代码签名证书 |
| 被 Defender 隔离/报毒（未签名 Rust 二进制常见误报） | 无签名 + 信誉不足 | 从保护历史恢复 + 对该构建目录加排除；长期方案同上（签名） |
| 双击 exe/安装包弹 UAC"是否允许更改" | MSI 是机器级安装；NSIS 便携版不应弹 | 改用 NSIS setup.exe 或便携 exe（均不需要管理员） |
| 双击没反应/闪退 | v0.1.1 前无提示；旧版会因 WebView2 数据目录被占用静默崩溃 | 升级 v0.1.1+，看弹窗与 `%LOCALAPPDATA%\RoboChat\startup-error.log`；结束残留 RoboChat/msedgewebview2 进程 |
| 提示"RoboChat 已经在运行"但看不到窗口 | 上个实例残留或窗口卡住 | 任务管理器结束 RoboChat 进程后重开 |
| **只有管理员身份才能启动**（普通双击失败） | 曾用管理员启动（如 MSI 安装完成后勾选"运行"、右键"以管理员身份运行"）导致 WebView2 数据目录归管理员所有 | v0.1.5+ 自动修复：以管理员启动一次会重置目录权限，之后**普通双击**即可；旧版用管理员执行 `scripts/fix-webview-permission.ps1`，或删除 `%LOCALAPPDATA%\com.robochat.desktop` 后普通启动。**以后不要用管理员运行** |
| 在其他电脑上无法启动，不知道原因 | 环境差异（WebView2 缺失、数据目录权限、SmartScreen/安全策略等） | 在目标电脑用**普通权限**运行：`powershell -ExecutionPolicy Bypass -File scripts/collect-startup-diagnostics.ps1`，把桌面生成的 `RoboChat-diagnostics.txt` 反馈 |
| 报 `0x800700AA 请求的资源在使用中` | 另一个实例/残留 WebView2 占用同一数据目录 | 结束 RoboChat/msedgewebview2 进程；确保只运行一个实例；必要时 `--reset-webview-data` |
| 报 `拒绝访问 (os error 5)`（启动时） | WebView2 数据目录不可写（权限/系统策略） | 管理员执行修复脚本重置目录并交还当前用户；不要用管理员运行应用 |
| `rustc ... is not applicable to the 'stable-...-msvc' toolchain` | MSVC 工具链组件缺失/损坏 | `rustup toolchain uninstall stable-x86_64-pc-windows-msvc` 后按 §1.1 重装 |
| `link.exe` 报错 / 链接到 GNU 库 | PATH 中 MSYS2 的 `link.exe` 抢占 MSVC | 用 **Visual Studio Developer PowerShell** 构建，或把 MSVC 工具链放 PATH 前面 |
| `Cannot find module '@tauri-apps/cli/tauri.js'` | 旧的 node_modules 布局残留（曾切换 pnpm link 模式） | 删除根与各包 `node_modules` 后 `pnpm install`；或 `pnpm install --force` |
| `Cannot find native binding`（rolldown/esbuild） | pnpm 可选平台原生依赖缺失 | `pnpm install --force`；仍失败则删除 `node_modules` 重装 |
| `Failed to load transformWithEsbuild` | Vite 8 已移除内置 esbuild，配置里不应写 `minify: 'esbuild'` | 仓库配置已修正（使用 Vite 8 默认 Oxc/Rolldown 压缩），不要改回 |
| `failed to download NSIS/WiX` | 打包工具下载失败 | 配置代理后重试；或先只构建 `--no-bundle` 验证编译 |
| `WebView2` 缺失，安装后打不开 | 系统未装运行时 | 安装 Evergreen WebView2 Runtime |
| 构建成功但登录报“无法连接服务器” | 服务端未启动 / 地址不对 | 确认 `http://127.0.0.1:8000/healthz` 可访问；远程部署时按 §4 注入地址 |
| 首次构建非常慢 | 编译全部 Rust 依赖 | 正常（3–10 分钟）；配置 cargo 镜像可加速 |
| 打包体积大 | WebView2 不随包分发（使用系统运行时） | 正常（安装包约 2–10 MB） |
| Tauri CLI 报 `tauri.conf.json` schema 错误 | 配置与 CLI 版本不匹配 | 升级 `@tauri-apps/cli` 后按官方 schema 调整 |
| 构建时报找不到 `signtool.exe` | 未安装 Windows SDK | 安装 Windows 10/11 SDK（含签名工具），或去掉 `-Sign` 构建未签名版 |
| 签名后 `Get-AuthenticodeSignature` 仍为 `NotSigned` | 打包器 patch 了主程序 | 使用 v0.1.3+ 构建脚本（会自动补签）；或手动跑 `scripts/sign-windows.ps1 -Thumbprint <SHA1>` |
| 自签名构建后其他电脑仍提示"未知发布者" | 自签名证书未被其他机器信任 | 正式分发必须购买 CA 代码签名证书（OV/EV/Azure Trusted Signing） |
| MSI 打包报 WiX/ICE 错误 | 运行环境无 Windows Installer 服务（容器/受限环境） | 用 NSIS（`-Bundles nsis`）或改用 CI 构建 MSI |
| 服务端扩展不生效 / 目录"不存在" | `BOT_EXTENSIONS_DIR` 指向的目录未创建（默认 `apps/server/extensions`） | 目录不存在**不报错**，`catalog` 返回 `directory_exists=false`；按 §1.4 创建目录放入扩展，再点「刷新服务端目录」 |

---

## 7. 构建产物是否提交仓库？

**不提交**。`target/`、`dist/`、`bundle/` 均在 `.gitignore` 中；安装包通过 GitHub Actions Artifacts 或内部文件服务器分发。
