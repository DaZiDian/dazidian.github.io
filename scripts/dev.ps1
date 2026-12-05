# 一键启动（Windows PowerShell）：前端 + Rust API + Go API
# 用法：powershell -ExecutionPolicy Bypass -File scripts/dev.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "找不到 node，请先安装 Node.js 18+"
  }
  node scripts/dev.mjs @args
} finally {
  Pop-Location
}
