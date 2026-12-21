#!/usr/bin/env node
/**
 * 百度普通收录 API 推送。
 *
 *   $env:BAIDU_PUSH_TOKEN="xxxx"      # PowerShell
 *   export BAIDU_PUSH_TOKEN="xxxx"    # bash
 *
 *   pnpm run submit:baidu                 // 推送 sitemap 里全部 URL（每批 10 条）
 *   pnpm run submit:baidu -- --dry        // 只打印，不发送
 *   pnpm run submit:baidu -- https://dz1d.vip/about/   // 只推指定 URL
 *   pnpm run submit:baidu -- --only-new   // 只推本地记录的“没推过”的 URL
 *
 * 说明：
 *  - 百度单次最多 10 条，每日配额见搜索资源平台（普通收录 → API 提交）。
 *  - token 在 百度搜索资源平台 → 普通收录 → API 提交 页面里；
 *    形如 http://data.zz.baidu.com/urls?site=https://dz1d.vip&token=XXXXXXXX
 *    这里只需要 token 部分。
 *  - 不要把 token 写进仓库：CI 里用 Secrets，本地用环境变量或 .env.local。
 */
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const HOST = "https://dz1d.vip";
const SITE = "https://dz1d.vip";
const BATCH = 10;
const STATE = path.join(ROOT, "docs", ".baidu-pushed.json");

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const onlyNew = args.includes("--only-new");
const explicit = args.filter((a) => /^https?:\/\//.test(a));

const TOKEN =
  process.env.BAIDU_PUSH_TOKEN ||
  process.env.BAIDU_TOKEN ||
  "";

async function sitemapUrls() {
  const res = await fetch(`${HOST}/sitemap.xml`, { headers: { "cache-control": "no-cache" } });
  if (!res.ok) throw new Error(`sitemap HTTP ${res.status}`);
  const xml = await res.text();
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
}

async function loadState() {
  if (!existsSync(STATE)) return [];
  try {
    const raw = JSON.parse(await readFile(STATE, "utf8"));
    return Array.isArray(raw.pushed) ? raw.pushed : [];
  } catch {
    return [];
  }
}

async function saveState(pushed) {
  const merged = [...new Set([...(await loadState()), ...pushed])];
  await writeFile(STATE, JSON.stringify({ updated: new Date().toISOString(), pushed: merged }, null, 2) + "\n");
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

let urls = explicit.length ? explicit : await sitemapUrls();
if (onlyNew) {
  const pushed = new Set(await loadState());
  urls = urls.filter((u) => !pushed.has(u));
}

console.log(`site : ${SITE}`);
console.log(`urls : ${urls.length}${onlyNew ? " (only new)" : ""}`);
for (const u of urls) console.log("  " + u);

if (dry) {
  console.log(`\ndry run — token ${TOKEN ? "已设置" : "缺失"}, nothing sent`);
  process.exit(0);
}

if (!TOKEN) {
  console.error("\n缺少 BAIDU_PUSH_TOKEN。");
  console.error('PowerShell: $env:BAIDU_PUSH_TOKEN="你的token"; pnpm run submit:baidu');
  process.exit(2);
}

const batches = chunk(urls, BATCH);
let ok = 0;
const accepted = [];

for (const [i, batch] of batches.entries()) {
  const endpoint = `http://data.zz.baidu.com/urls?site=${encodeURIComponent(SITE)}&token=${encodeURIComponent(TOKEN)}`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: batch.join("\n"),
  });
  const text = (await res.text()).trim();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* 百度有时返回纯文本错误 */
  }

  const label = `[${i + 1}/${batches.length}]`;
  if (res.ok && parsed && (parsed.success > 0 || parsed.success === undefined)) {
    ok += batch.length;
    accepted.push(...batch);
    console.log(`${label} ${res.status} success=${parsed.success ?? "?"} remain=${parsed.remain ?? "?"}`);
  } else {
    console.log(`${label} ${res.status} ${text.slice(0, 300)}`);
    if (parsed?.not_valid?.length) console.log(`        not_valid: ${parsed.not_valid.slice(0, 5).join(", ")}`);
    if (parsed?.not_same_site?.length) console.log(`        not_same_site: ${parsed.not_same_site.slice(0, 5).join(", ")}`);
  }

  if (i < batches.length - 1) await new Promise((r) => setTimeout(r, 600));
}

if (accepted.length) await saveState(accepted);
console.log(`\ndone: ${ok}/${urls.length} accepted`);
if (ok === 0) process.exit(1);
