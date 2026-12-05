#!/usr/bin/env bash
# 一键启动（Linux / macOS）：前端 + Rust API + Go API
# 用法：bash scripts/dev.sh [--no-api|--no-web|--build]
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
command -v node >/dev/null 2>&1 || { echo "找不到 node，请先安装 Node.js 18+"; exit 1; }
exec node scripts/dev.mjs "$@"
