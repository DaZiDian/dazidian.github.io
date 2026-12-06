#!/usr/bin/env node
/**
 * 把站点 URL 推送给 IndexNow（Bing / Yandex / Seznam / Naver 共用协议）。
 *
 *   node scripts/submit-indexnow.mjs                  // 提交 sitemap 里全部 URL
 *   node scripts/submit-indexnow.mjs https://dz1d.vip/posts/19-y-o/  // 只提交指定 URL
 *   node scripts/submit-indexnow.mjs --dry            // 只打印，不发送
 *
 * 前置条件：public/<KEY>.txt 里写着同一个 KEY（部署后可通过
 * https://dz1d.vip/<KEY>.txt 访问）。
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const KEY = "3efdf94771d7432c0d512dcb57556027";
const HOST = "dz1d.vip";
const ENDPOINT = "https://api.indexnow.org/indexnow";

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const explicit = args.filter((a) => /^https?:\/\//.test(a));

async function sitemapUrls() {
  const res = await fetch(`https://${HOST}/sitemap.xml`);
  if (!res.ok) throw new Error(`sitemap HTTP ${res.status}`);
  const xml = await res.text();
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
}

async function assertKeyHosted() {
  const res = await fetch(`https://${HOST}/${KEY}.txt`);
  if (!res.ok) throw new Error(`key file HTTP ${res.status}（先部署 public/${KEY}.txt）`);
  const text = (await res.text()).trim();
  if (text !== KEY) throw new Error(`key file mismatch: ${text.slice(0, 16)}…`);
}

const urls = explicit.length ? explicit : await sitemapUrls();
console.log(`URLs: ${urls.length}`);
for (const u of urls.slice(0, 25)) console.log("  " + u);

if (dry) {
  console.log("dry run, nothing sent");
  process.exit(0);
}

await assertKeyHosted();

const res = await fetch(ENDPOINT, {
  method: "POST",
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify({
    host: HOST,
    key: KEY,
    keyLocation: `https://${HOST}/${KEY}.txt`,
    urlList: urls,
  }),
});

const text = await res.text();
console.log(`IndexNow -> ${res.status} ${res.statusText}${text ? "\n" + text.slice(0, 400) : ""}`);
if (!res.ok) process.exit(1);
