# 兼容 Windows PowerShell 5.1 / PowerShell 7
<#
.SYNOPSIS
    一键构建 RoboChat Windows 桌面安装包（Tauri 2）

.DESCRIPTION
    预检环境（Node/pnpm/Rust MSVC/VS 工具链/WebView2）→ 安装依赖 → 构建前端 → 编译 Tauri → 输出安装包路径。
    只影响当前会话的环境变量（不会修改全局 rustup 默认工具链）。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -SkipChecks      # 已确认环境，跳过预检

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -Debug           # 构建 debug 版（不含安装包，仅供本地运行）

.EXAMPLE
    # 签名构建（先运行 scripts/generate-dev-cert.ps1 生成并信任开发证书）
    powershell -ExecutionPolicy Bypass -File scripts/build-desktop.ps1 -Sign -CertThumbprint <SHA1指纹>
#>
param(
    [switch]$SkipChecks,
    [switch]$Debug,
    [string]$ApiBaseUrl = '',
    # 代码签名（可选）：-Sign 使用证书指纹签名安装包与主程序
    [switch]$Sign,
    [string]$CertThumbprint = '',
    [string]$TimestampUrl = '',
    # 可选：只构建指定安装包类型（nsis / msi），默认使用 tauri.conf 的 targets
    [string]$Bundles = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Write-Step([string]$Message) { Write-Host "`n▶ $Message" -ForegroundColor Cyan }
function Write-Ok([string]$Message) { Write-Host "  ✔ $Message" -ForegroundColor Green }
function Write-Warn([string]$Message) { Write-Host "  ! $Message" -ForegroundColor Yellow }
function Fail([string]$Message) {
    Write-Host "`n✖ $Message" -ForegroundColor Red
    exit 1
}

function Require-Command([string]$Name, [string]$Hint) {
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        Fail "缺少命令 $Name。$Hint"
    }
}

# ---------------------------------------------------------------------------
# 0. 预检
# ---------------------------------------------------------------------------
if (-not $SkipChecks) {
    Write-Step '环境预检'

    Require-Command node '安装 Node.js 24 LTS：https://nodejs.org/'
    Require-Command pnpm '安装 pnpm：corepack enable 或 npm i -g pnpm'
    Require-Command rustup '安装 Rust：https://rustup.rs/'
    Require-Command cargo '安装 Rust：https://rustup.rs/'

    $nodeVersion = (node --version).TrimStart('v').Split('.')[0] -as [int]
    if ($nodeVersion -lt 22) { Fail "Node.js 版本过低（当前 $(node --version)），要求 >= 22" }
    Write-Ok "Node.js $(node --version) / pnpm $(pnpm --version)"

    # Rust：优先使用 MSVC 工具链（Tauri Windows 必需）
    $toolchains = rustup toolchain list 2>$null
    $msvcToolchain = ($toolchains | Select-String -Pattern 'stable-x86_64-pc-windows-msvc' | Select-Object -First 1)
    if (-not $msvcToolchain) {
        Fail @'
未找到 MSVC Rust 工具链（Tauri Windows 构建必需）。请执行：
  rustup toolchain install stable-x86_64-pc-windows-msvc --profile minimal
'@
    }
    $env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-msvc'
    $rustcVersion = (& rustc +stable-x86_64-pc-windows-msvc --version 2>&1 | Select-Object -First 1)
    if ($LASTEXITCODE -ne 0) {
        Fail @'
MSVC Rust 工具链不完整（rustc 无法运行）。修复：
  rustup toolchain uninstall stable-x86_64-pc-windows-msvc
  rustup toolchain install stable-x86_64-pc-windows-msvc --profile minimal
'@
    }
    Write-Ok "Rust: $rustcVersion（Tauri 2 需要较新的 stable，旧版请 rustup update stable）"

    # Visual Studio C++ 生成工具
    $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
    if (Test-Path $vswhere) {
        $vcPath = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null
        if (-not $vcPath) { Fail '未检测到 Visual Studio C++ 生成工具，请安装 VS Build Tools（含“使用 C++ 的桌面开发”）' }
        Write-Ok "MSVC: $vcPath"
        $vswhereOutput = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null
        if ($vswhereOutput) { Write-Ok 'Windows SDK / VC 工具链已就绪' }
    } else {
        Write-Warn '未检测到 VS 安装器（vswhere）；若编译时报 link.exe 相关错误，请安装 VS Build Tools'
    }

    # PATH 中 MSYS2 link.exe 抢占 MSVC 链接器的风险
    $linkCmd = Get-Command link.exe -ErrorAction SilentlyContinue
    if ($linkCmd -and $linkCmd.Source -match '\\MG\\usr\\bin\\link\.exe') {
        Write-Warn "PATH 中的 $($linkCmd.Source) 可能抢占 MSVC 链接器；如构建失败请改用 Visual Studio Developer PowerShell"
    }

    # WebView2 运行时（仅影响安装后能否运行，不影响构建）
    $wv2 = Get-ItemProperty 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' -ErrorAction SilentlyContinue
    if ($wv2) { Write-Ok "WebView2 Runtime $($wv2.pv)" } else { Write-Warn '未检测到 WebView2 Runtime（Windows 10/11 一般内置；安装包可引导用户安装）' }

    if ($ApiBaseUrl) {
        Write-Ok "构建期 API 地址：$ApiBaseUrl"
    } else {
        Write-Warn '未指定 -ApiBaseUrl，桌面端将使用默认 http://127.0.0.1:8000（本机服务端）'
    }
} else {
    $env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-msvc'
}

# ---------------------------------------------------------------------------
# 1. 依赖
# ---------------------------------------------------------------------------
Write-Step '安装前端依赖（pnpm）'
# 非交互环境（CI/脚本）下 pnpm 需要 CI=true 才允许自动清理/重建 node_modules
$previousCI = $env:CI
$env:CI = 'true'
try {
    if (-not (Test-Path (Join-Path $root 'node_modules'))) {
        pnpm install
    } else {
        pnpm install --frozen-lockfile
    }
} finally {
    if ([string]::IsNullOrEmpty($previousCI)) { Remove-Item Env:CI -ErrorAction SilentlyContinue } else { $env:CI = $previousCI }
}
if ($LASTEXITCODE -ne 0) { Fail 'pnpm install 失败' }
Write-Ok '前端依赖就绪'

# ---------------------------------------------------------------------------
# 1.5 代码签名配置（可选）
# ---------------------------------------------------------------------------
$signingOverridePath = ''
$effectiveThumbprint = $CertThumbprint
if (-not $effectiveThumbprint -and $env:ROBOCHAT_CERT_THUMBPRINT) { $effectiveThumbprint = $env:ROBOCHAT_CERT_THUMBPRINT }
if (-not $TimestampUrl -and $env:ROBOCHAT_TIMESTAMP_URL) { $TimestampUrl = $env:ROBOCHAT_TIMESTAMP_URL }

if ($Sign -or $effectiveThumbprint) {
    Write-Step '配置代码签名'
    if (-not $effectiveThumbprint) {
        Write-Warn '已请求签名，但未提供证书指纹（-CertThumbprint 或 ROBOCHAT_CERT_THUMBPRINT），本次构建未签名版本。'
        Write-Warn '先生成开发证书：powershell -ExecutionPolicy Bypass -File scripts/generate-dev-cert.ps1'
    } else {
        $cert = Get-ChildItem 'Cert:\CurrentUser\My' -ErrorAction SilentlyContinue |
            Where-Object { $_.Thumbprint -eq $effectiveThumbprint } | Select-Object -First 1
        if (-not $cert) { Fail "证书不存在于 CurrentUser\My：$effectiveThumbprint（先运行 generate-dev-cert.ps1 或导入 PFX）" }
        if (-not $cert.HasPrivateKey) { Fail "证书缺少私钥，无法签名：$effectiveThumbprint" }
        Write-Ok "签名证书: $($cert.Subject)（SHA1 $effectiveThumbprint）"

        $windowsConfig = [ordered]@{
            certificateThumbprint = $effectiveThumbprint
            digestAlgorithm       = 'sha256'
        }
        if ($TimestampUrl) {
            $windowsConfig.timestampUrl = $TimestampUrl
            Write-Ok "时间戳服务: $TimestampUrl"
        }
        $overrideDir = Join-Path $root '.cache\signing'
        New-Item -ItemType Directory -Force -Path $overrideDir | Out-Null
        $signingOverridePath = Join-Path $overrideDir 'tauri-sign-override.json'
        @{ bundle = @{ windows = $windowsConfig } } | ConvertTo-Json -Depth 6 |
            Set-Content -LiteralPath $signingOverridePath -Encoding UTF8
        Write-Ok "签名配置: $signingOverridePath"
    }
}

# TCP TLS 代理（Go，含内置 CA）——必须在 Tauri 打包前生成 sidecar 资源
Write-Step '构建 TCP TLS 代理（Go）'
& (Join-Path $PSScriptRoot 'build-tcp-tls.ps1')

# ---------------------------------------------------------------------------
# 2. 构建
# ---------------------------------------------------------------------------
Write-Step '构建 Tauri 桌面应用（首次编译需要数分钟）'
if ($ApiBaseUrl) {
    $env:VITE_API_BASE_URL = $ApiBaseUrl
    Write-Ok "已注入 VITE_API_BASE_URL=$ApiBaseUrl"
}

$tauriArgs = @('--filter', '@robochat/desktop', 'tauri', 'build')
if ($Debug) { $tauriArgs += '--debug' }
if ($signingOverridePath) { $tauriArgs += @('--config', $signingOverridePath) }
if ($Bundles) { $tauriArgs += @('--bundles', $Bundles) }

pnpm @tauriArgs
if ($LASTEXITCODE -ne 0) { Fail 'Tauri 构建失败，请查看上方 cargo 输出' }

# 打包器（NSIS/MSI）会对主程序做 bundle 标记 patch，会使构建期签名失效；
# 这里对便携版 exe 补签一次，保证分发出去的 exe 也是有效签名。
if ($signingOverridePath -and -not $Debug) {
    Write-Step '补签主程序（打包会破坏构建期签名）'
    $releaseExe = Join-Path $root 'apps\desktop\src-tauri\target\release\robochat-desktop.exe'
    if (Test-Path $releaseExe) {
        & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'scripts\sign-windows.ps1') -Thumbprint $effectiveThumbprint -Files $releaseExe
        if ($LASTEXITCODE -ne 0) { Write-Warn '主程序补签失败（安装包本身已由 Tauri 签名）' }
    }
}

# ---------------------------------------------------------------------------
# 3. 产物
# ---------------------------------------------------------------------------
$profile = if ($Debug) { 'debug' } else { 'release' }
$bundleDir = Join-Path $root "apps\desktop\src-tauri\target\$profile\bundle"
$exePath = Join-Path $root "apps\desktop\src-tauri\target\$profile\robochat-desktop.exe"

Write-Step '构建产物'
if (Test-Path $exePath) { Write-Host "  可执行文件: $exePath" }
if (Test-Path $bundleDir) {
    $currentVersion = (Get-Content (Join-Path $root 'apps\desktop\src-tauri\tauri.conf.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
    $installers = Get-ChildItem $bundleDir -Recurse -Include *.msi, *.exe -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like ('*_' + $currentVersion + '_*') }
    if ($installers) {
        Write-Host '  安装包:' -ForegroundColor Green
        foreach ($installer in $installers) {
            Write-Host ("    - {0}  ({1:N1} MB)" -f $installer.FullName, ($installer.Length / 1MB))
        }
    } else {
        Write-Warn "bundle 目录存在但未找到安装包: $bundleDir"
    }
} else {
    Write-Warn "未找到 bundle 目录: $bundleDir"
}

# ---------------------------------------------------------------------------
# 4. 签名验证（如已配置签名）
# ---------------------------------------------------------------------------
if ($signingOverridePath) {
    Write-Step '验证代码签名'
    $version = (Get-Content (Join-Path $root 'apps\desktop\src-tauri\tauri.conf.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
    $targets = @()
    if (Test-Path $exePath) { $targets += Get-Item $exePath }
    if (Test-Path $bundleDir) {
        $targets += Get-ChildItem $bundleDir -Recurse -Include *.msi, *.exe -File -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -like ('*_' + $version + '_*') }
    }
    $invalid = 0
    foreach ($target in $targets) {
        $signature = Get-AuthenticodeSignature $target.FullName
        if ($signature.Status -eq 'Valid') {
            Write-Host ('  [OK] ' + $target.Name + ' -> ' + $signature.SignerCertificate.Subject) -ForegroundColor Green
        } else {
            Write-Host ('  [X]  ' + $target.Name + ' -> ' + $signature.Status) -ForegroundColor Red
            $invalid++
        }
    }
    if ($invalid -gt 0) {
        Write-Warn '存在签名无效的产物：若为自签名证书，请先在本机信任（scripts/generate-dev-cert.ps1）。'
        Write-Warn '可单独重试验证：powershell -ExecutionPolicy Bypass -File scripts/sign-windows.ps1 -VerifyOnly'
    } else {
        Write-Ok '所有产物签名有效（已签名安装包）'
    }
}

Write-Host "`n构建完成" -ForegroundColor Green
