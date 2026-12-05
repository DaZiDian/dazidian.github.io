#!/usr/bin/env node
/**
 * 一键启动 前端 + Rust API + Go API（Windows / Linux / macOS 通用）。
 *
 *   node scripts/dev.mjs            # 全部启动
 *   node scripts/dev.mjs --no-api   # 只起前端
 *   node scripts/dev.mjs --no-web   # 只起两个 API
 *   node scripts/dev.mjs --build    # 先编译 Go 二进制再跑（默认 go run）
 *
 * 依赖：node 18+、pnpm、go、cargo 都在 PATH 上。
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const isWin = process.platform === "win32";
const args = new Set(process.argv.slice(2));

const WEB_PORT = 5175;
const GO_PORT = 8788;
const RUST_PORT = 8787;

const children = [];
let shuttingDown = false;

function log(tag, line) {
  for (const l of String(line).split(/\r?\n/)) {
    if (l.trim()) console.log(`${tag} ${l}`);
  }
}

function loadEnvFile(file) {
  const out = {};
  if (!existsSync(file)) return out;
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i <= 0) continue;
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[line.slice(0, i)] = v;
  }
  return out;
}

const localEnv = loadEnvFile(join(root, "services/api-go/.env.local"));

function start(name, cmd, cmdArgs, opts = {}) {
  const tag = `[${name}]`.padEnd(9);
  let child;
  try {
    // Windows 上跑 pnpm 需要 cmd.exe；用单条命令字符串避免 shell:true 的 DEP0190 警告。
    if (isWin && /\.(cmd|bat)$/i.test(cmd)) {
      child = spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", [cmd, ...cmdArgs].join(" ")], {
        cwd: opts.cwd || root,
        env: { ...process.env, ...(opts.env || {}) },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } else {
      child = spawn(cmd, cmdArgs, {
        cwd: opts.cwd || root,
        env: { ...process.env, ...(opts.env || {}) },
        stdio: ["ignore", "pipe", "pipe"],
      });
    }
  } catch (err) {
    log(tag, `启动失败：${err.message}`);
    return null;
  }
  child.stdout.on("data", (b) => log(tag, b));
  child.stderr.on("data", (b) => log(tag, b));
  child.on("error", (err) => log(tag, `无法运行 ${cmd}：${err.message}`));
  child.on("exit", (code) => {
    if (!shuttingDown && code) log(tag, `进程退出（code ${code}）`);
  });
  children.push(child);
  return child;
}

function killTree(child) {
  if (!child || child.killed) return;
  if (isWin) {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try { process.kill(-child.pid, "SIGTERM"); } catch { try { child.kill("SIGTERM"); } catch {} }
  }
}

// 端口是否空闲：true = 可以监听，false = 已被占用
function portFree(port) {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once("error", () => resolve(false));
    srv.once("listening", () => srv.close(() => resolve(true)));
    srv.listen(port, "127.0.0.1");
  });
}

async function waitFor(url, timeoutMs = 40000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 600));
  }
  return false;
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("\n正在停止所有服务…");
  for (const c of children) killTree(c);
  setTimeout(() => process.exit(code), 400);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

const wantWeb = !args.has("--no-web");
const wantApi = !args.has("--no-api");

async function main() {
  const reused = new Set();

  if (wantApi) {
    if (!(await portFree(GO_PORT))) {
      reused.add("go");
      console.log(`[go]    端口 ${GO_PORT} 已被占用，复用现有进程（如需重启请先关掉它）`);
    } else {
      const goExe = join(root, "services/api-go", isWin ? "dazidian-auth.exe" : "dazidian-auth");
      if (args.has("--build") || !existsSync(goExe)) {
        console.log("[go] 编译 dazidian-auth…");
        await new Promise((resolve) => {
          const b = spawn("go", ["build", "-o", isWin ? "dazidian-auth.exe" : "dazidian-auth", "."], {
            cwd: join(root, "services/api-go"),
            stdio: "inherit",
          });
          b.on("exit", resolve);
        });
      }
      start("go", goExe, [], { env: localEnv });
    }

    if (!(await portFree(RUST_PORT))) {
      reused.add("rust");
      console.log(`[rust]  端口 ${RUST_PORT} 已被占用，复用现有进程（如需重启请先关掉它）`);
    } else {
      start("rust", "cargo", ["run", "--manifest-path", join("services/api-rust/Cargo.toml")], {
        env: { CONTENT_PATH: localEnv.CONTENT_PATH || join(root, "data/content.json") },
      });
    }
  }

  if (wantWeb) {
    if (!(await portFree(WEB_PORT))) {
      reused.add("web");
      console.log(`[web]   端口 ${WEB_PORT} 已被占用，复用现有进程（如需重启请先关掉它）`);
    } else {
      start("web", isWin ? "pnpm.cmd" : "pnpm", ["--dir", "apps/web", "dev", "--strictPort"], {
        env: { VITE_API_BASE: "" },
      });
    }
  }

  if (wantApi) {
    const [rustOk, goOk] = await Promise.all([
      waitFor(`http://127.0.0.1:${RUST_PORT}/api/health`),
      waitFor(`http://127.0.0.1:${GO_PORT}/api/go/health`),
    ]);
    console.log(`[status] rust=${rustOk ? "ok" : "down"}${reused.has("rust") ? "(reused)" : ""} go=${goOk ? "ok" : "down"}${reused.has("go") ? "(reused)" : ""}`);
  }
  if (wantWeb) {
    const webOk = await waitFor(`http://127.0.0.1:${WEB_PORT}/`);
    console.log(`[status] web=${webOk ? "ok" : "down"}${reused.has("web") ? "(reused)" : ""}  →  http://localhost:${WEB_PORT}/`);
  }
  console.log("按 Ctrl+C 停止。");
}

main().catch((err) => {
  console.error(err);
  shutdown(1);
});
