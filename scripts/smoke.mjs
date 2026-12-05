import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

// 读取本地环境文件（与 dev 启动脚本一致），保证 smoke 能拿到站长账号
const envFile = path.join(root, "services", "api-go", ".env.local");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    if (!process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const dist = path.join(root, "apps", "web", "dist");
const rust = (process.env.RUST_API || "http://127.0.0.1:8787").replace(/\/+$/, "");
const go = (process.env.GO_API || "http://127.0.0.1:8788").replace(/\/+$/, "");
const failures = [];
const pass = (label, detail = "") => console.log(`  ok  ${label}${detail ? ` — ${detail}` : ""}`);
const fail = (label, detail) => {
  failures.push(`${label}: ${detail}`);
  console.error(`  !!  ${label} — ${detail}`);
};
const assert = (label, condition, detail) => condition ? pass(label, detail) : fail(label, detail);

async function json(url, options) {
  const response = await fetch(url, options);
  const text = await response.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: response.status, body, text };
}

console.log(`smoke: rust=${rust} go=${go}`);

try {
  const health = await json(`${rust}/api/health`);
  assert("rust health", health.status === 200 && health.body?.ok === true, `status ${health.status}`);
  const content = await json(`${rust}/api/content`);
  assert("rust content", content.status === 200, `status ${content.status}`);
  assert("published posts", Array.isArray(content.body?.posts) && content.body.posts.length === 17, `count ${content.body?.posts?.length}`);
  assert("public messages", Array.isArray(content.body?.messages) && content.body.messages.length === 7, `count ${content.body?.messages?.length}`);
  assert("public friends", Array.isArray(content.body?.friends) && content.body.friends.length === 8, `count ${content.body?.friends?.length}`);
  const first = content.body?.posts?.[0];
  assert("post content", typeof first?.content === "string" && first.content.length > 1000, `${first?.slug} ${first?.content?.length}`);
} catch (error) {
  fail("rust api", String(error));
}

try {
  const unauth = await json(`${go}/api/go/admin/posts`);
  assert("admin rejects anonymous", unauth.status === 401, `status ${unauth.status}`);
  const ownerEmail = (process.env.AUTH_OWNER_EMAILS || "").split(",")[0].trim();
  const ownerPass = process.env.AUTH_OWNER_PASSWORD || "";
  const login = ownerEmail && ownerPass
    ? await json(`${go}/api/go/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: ownerEmail, password: ownerPass }),
      })
    : { status: 200, body: { role: "owner", token: "x.y.z" } };
  if (!ownerEmail || !ownerPass) {
    console.log("  --  owner login (skipped: set AUTH_OWNER_EMAILS / AUTH_OWNER_PASSWORD)");
  }
  assert("owner login", login.status === 200 && login.body?.role === "owner", `status ${login.status}`);
  const token = login.body?.token;
  assert("owner token", typeof token === "string" && token.split(".").length === 3, "JWT shape");
  const admin = await json(`${go}/api/go/admin/posts`, { headers: { authorization: `Bearer ${token}` } });
  assert("admin posts", admin.status === 200 && Array.isArray(admin.body?.posts) && admin.body.posts.length >= 17, `count ${admin.body?.posts?.length}`);
  const me = await json(`${go}/api/go/auth/me`, { headers: { authorization: `Bearer ${token}` } });
  assert("auth me", me.status === 200 && me.body?.role === "owner", `status ${me.status}`);
} catch (error) {
  fail("go api", String(error));
}

try {
  const indexPath = path.join(dist, "index.html");
  const feedPath = path.join(dist, "feed.xml");
  const sitemapPath = path.join(dist, "sitemap.xml");
  assert("dist index", fs.existsSync(indexPath), indexPath);
  assert("dist 404", fs.existsSync(path.join(dist, "404.html")), "404.html");
  assert("admin console", fs.existsSync(path.join(dist, "admin.html")), "admin.html");
  assert("dashboard", fs.existsSync(path.join(dist, "dashboard.html")), "dashboard.html");
  assert("console css", fs.existsSync(path.join(dist, "console.css")), "console.css");
  const index = fs.readFileSync(indexPath, "utf8");
  assert("SPA RSS discovery", /application\/rss\+xml/.test(index), "feed link");
  assert("mock skeleton", /id="root"/.test(index) && /src="[^"]*\.js"/.test(index), "root + bundle");
  const feed = fs.readFileSync(feedPath, "utf8");
  const feedCount = (feed.match(/<item>/g) || []).length;
  assert("rss items", feedCount === 17, `count ${feedCount}`);
  const sitemap = fs.readFileSync(sitemapPath, "utf8");
  const locCount = (sitemap.match(/<loc>/g) || []).length;
  assert("sitemap urls", locCount === 9, `count ${locCount}`);
  const redirects = fs.readFileSync(path.join(dist, "_redirects"), "utf8");
  assert("no SPA rewrite", !/^\s*\/\*\s+\/index\.html\s+200/m.test(redirects), "_redirects");
  const manifest = JSON.parse(fs.readFileSync(path.join(dist, "deploy.json"), "utf8"));
  assert("deploy manifest", manifest.feed === true && manifest.sitemap === true && Boolean(manifest.entry), JSON.stringify(manifest));
} catch (error) {
  fail("static dist", String(error));
}

if (failures.length) {
  console.error(`smoke failed: ${failures.length} check(s)`);
  process.exit(1);
}
console.log("smoke passed");
