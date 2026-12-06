#requires -Version 5.1
<#
.SYNOPSIS
  构建随桌面端分发的 TCP TLS 代理（Go）。

.DESCRIPTION
  把客户端 CA 复制到 sidecar 源码目录（go:embed），然后用 Go 编译出
  apps/desktop/src-tauri/binaries/robochat-tcp-tls.exe。
  桌面端 Tauri 会把该文件作为资源打包；Rust 侧 tcp_client 负责拉起它。

.PARAMETER Verbose
  输出更多构建信息。
#>
param(
    [switch]$Verbose
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$sidecar = Join-Path $root 'apps/desktop/sidecar/tcp-tls'
$caSource = Join-Path $root 'apps/desktop/src-tauri/certs/ca.crt'
$binDir = Join-Path $root 'apps/desktop/src-tauri/binaries'
$target = Join-Path $binDir 'robochat-tcp-tls.exe'

if (-not (Test-Path $caSource)) {
    throw "缺少客户端 CA：$caSource（先运行 scripts/gen_tls.py 生成证书）"
}
$go = Get-Command go -ErrorAction SilentlyContinue
if (-not $go) {
    throw '未找到 go 命令：请安装 Go 1.24+（X25519MLKEM768 依赖 Go 1.24+）'
}

New-Item -ItemType Directory -Force -Path $binDir | Out-Null
Copy-Item $caSource (Join-Path $sidecar 'ca.crt') -Force

Push-Location $sidecar
try {
    if ($Verbose) {
        & $go.Source build -v -trimpath -ldflags '-s -w -H windowsgui' -o $target .
    } else {
        & $go.Source build -trimpath -ldflags '-s -w -H windowsgui' -o $target .
    }
    if ($LASTEXITCODE -ne 0) {
        throw "go build 失败（exit $LASTEXITCODE）"
    }
} finally {
    Pop-Location
}

Write-Host "TCP TLS 代理已生成：$target"
Write-Host "Go 版本：$(& $go.Source version)"
