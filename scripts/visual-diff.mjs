// Dev-only harness: serves the built SPA at "/" and the HTML mockup at "/mock/",
// renders /__harness.html?route=home with both in fixed 1440x900 iframes and
// compares TEXT-RUN geometry: every visible text node (Range rect, font-size,
// colour) keyed by its string, so markup/class differences do not create noise.
// If a text run sits at the same place in both builds, the layout is equivalent.
//
//   node scripts/visual-diff.mjs
//   open http://127.0.0.1:4320/__harness.html?route=about&limit=30
//
// Dependency-free dev tool, never part of the production build.
import http from "node:http";
import { createReadStream, mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const appRoot = path.join(root, "apps", "web", "dist");
const mockRoot = path.resolve(root, "..", "mockups", "v2");
const port = Number(process.env.PORT || 4320);

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function serveFile(res, file, fallbackIndex) {
  let target = file;
  try {
    if (statSync(target).isDirectory()) target = path.join(target, "index.html");
  } catch {
    if (fallbackIndex) target = path.join(appRoot, "index.html");
    else {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
      return;
    }
  }
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    "content-type": types[ext] || "application/octet-stream",
    "cache-control": "no-store",
  });
  createReadStream(target).pipe(res);
}

const harness = String.raw`<!doctype html>
<meta charset="utf-8" />
<title>text geometry diff</title>
<style>
  html, body { margin: 0; background: #111; color: #ddd; font: 12px/1.4 monospace; }
  #panes { display: flex; gap: 8px; overflow: auto; }
  iframe { width: 1440px; flex: 0 0 1440px; height: 900px; border: 1px solid #333; background: #000; }
  pre { white-space: pre-wrap; padding: 8px; font-size: 11px; }
</style>
<div id="panes">
  <iframe id="mock"></iframe>
  <iframe id="app"></iframe>
</div>
<pre id="out">running…</pre>
<script>
const q = new URLSearchParams(location.search);
const route = q.get("route") || "home";
const modal = q.get("modal");
const mock = document.getElementById("mock");
const app = document.getElementById("app");
const out = document.getElementById("out");

function collect(doc) {
  const runs = [];
  const counts = new Map();
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const text = node.nodeValue.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const el = node.parentElement;
    if (!el || /^(script|style|noscript|template)$/i.test(el.tagName)) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const range = doc.createRange();
    range.selectNodeContents(node);
    const r = range.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const n = counts.get(text) || 0;
    counts.set(text, n + 1);
    runs.push({
      key: text + "#" + n,
      text,
      x: Math.round(r.x),
      y: Math.round(r.y),
      w: Math.round(r.width),
      h: Math.round(r.height),
      fs: cs.fontSize,
    });
  }
  return runs;
}

function settle(win) {
  return new Promise((resolve) => {
    const done = () => setTimeout(resolve, 700);
    if (win.document.readyState === "complete") done();
    else win.addEventListener("load", done, { once: true });
  });
}

(async () => {
  const hash = "#/" + route + (modal ? "/?modal=" + modal : "");
  mock.src = "/mock/index.html?noboot=1" + hash;
  app.src = "/?noboot=1" + hash;
  await Promise.all([settle(mock.contentWindow), settle(app.contentWindow)]);
  await new Promise((r) => setTimeout(r, 1500));
  const a = collect(mock.contentDocument);
  const b = collect(app.contentDocument);
  const mapB = new Map(b.map((n) => [n.key, n]));
  const keysA = new Set(a.map((n) => n.key));
  const missing = [];
  const deltas = [];
  let same = 0;
  for (const n of a) {
    const m = mapB.get(n.key);
    if (!m) { missing.push({ text: n.text.slice(0, 40), x: n.x, y: n.y }); continue; }
    const d = Math.max(Math.abs(n.x - m.x), Math.abs(n.y - m.y), Math.abs(n.w - m.w), Math.abs(n.h - m.h));
    if (d <= 3 && n.fs === m.fs) same++;
    else deltas.push({ key: n.key.slice(0, 40), d, mock: [n.x, n.y, n.w, n.h, n.fs], app: [m.x, m.y, m.w, m.h, m.fs] });
  }
  deltas.sort((p, r2) => r2.d - p.d);
  const extra = b.filter((n) => !keysA.has(n.key)).map((n) => n.text.slice(0, 40));
  const report = {
    route: route + (modal ? "/" + modal : ""),
    runs: [a.length, b.length],
    matchedExactly: same,
    missingCount: missing.length,
    extraCount: extra.length,
    deltaCount: deltas.length,
    missing: missing.slice(0, 15),
    deltas: deltas.slice(0, Number(q.get("limit") || 25)),
    extra: extra.slice(0, 10),
  };
  out.textContent = JSON.stringify(report, null, 1);
  document.title = "done";
  window.__report = report;
  const texts = { mock: mock.contentDocument.body.innerText, app: app.contentDocument.body.innerText };
  window.__texts = texts;
  fetch("/__save?route=" + encodeURIComponent(report.route), { method: "POST", body: JSON.stringify(texts) }).catch(() => {});
})();
</script>`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const p = decodeURIComponent(url.pathname);
  if (p === "/__save" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        const texts = JSON.parse(body);
        const name = (url.searchParams.get("route") || "route").replace(/[^\w.-]+/g, "_");
        const dir = path.join(root, ".diff");
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, name + ".mock.txt"), texts.mock);
        writeFileSync(path.join(dir, name + ".app.txt"), texts.app);
        res.writeHead(200); res.end("ok");
      } catch (e) { res.writeHead(400); res.end(String(e)); }
    });
    return;
  }
  if (p === "/__harness.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(harness);
    return;
  }
  if (p.startsWith("/mock/")) {
    const file = path.join(mockRoot, p.slice("/mock/".length));
    if (!file.startsWith(mockRoot)) { res.writeHead(403); res.end(); return; }
    serveFile(res, file || path.join(mockRoot, "index.html"), false);
    return;
  }
  const file = path.join(appRoot, p === "/" ? "index.html" : p.slice(1));
  if (!file.startsWith(appRoot)) { res.writeHead(403); res.end(); return; }
  serveFile(res, file, true);
});

server.listen(port, "127.0.0.1", () => {
  console.log("text geometry harness on http://127.0.0.1:" + port + "/__harness.html?route=home");
});
