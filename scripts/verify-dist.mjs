import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "apps", "web", "dist");
const required = ["index.html", "404.html", "_headers", "_redirects", "admin.html", "dashboard.html", "console.css", "terms.html", "privacy.html", "sitemap.xml", "robots.txt", "feed.xml"];

for (const name of required) {
  const file = path.join(dist, name);
  if (!fs.existsSync(file)) {
    console.error(`missing ${path.relative(root, file)}`);
    process.exit(1);
  }
}

const redirects = fs.readFileSync(path.join(dist, "_redirects"), "utf8");
if (/^\s*\/\*\s+\/index\.html\s+200\s*$/m.test(redirects)) {
  console.error("_redirects contains /* /index.html 200; static console pages would be shadowed");
  process.exit(1);
}

const feed = fs.readFileSync(path.join(dist, "feed.xml"), "utf8");
if (!/<rss\b/.test(feed) || !/<item>/.test(feed)) {
  console.error("feed.xml is not a populated RSS document");
  process.exit(1);
}

const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
const script = html.match(/src="([^"]*assets\/[^"]+\.js)"/)?.[1];
if (!script) {
  console.error("index.html does not reference a built JS bundle");
  process.exit(1);
}

const assets = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else assets.push(full);
  }
}
walk(path.join(dist, "assets"));

const summary = assets
  .filter((file) => /\.(js|css)$/.test(file))
  .map((file) => {
    const bytes = fs.readFileSync(file);
    return {
      file: path.relative(dist, file),
      raw: bytes.length,
      gzip: zlib.gzipSync(bytes, { level: 9 }).length,
    };
  });

if (!summary.length) {
  console.error("no JS/CSS assets found");
  process.exit(1);
}

const apiBase = (process.env.VITE_API_BASE || "").replace(/\/+$/, "");
fs.writeFileSync(
  path.join(dist, "deploy.json"),
  JSON.stringify(
    {
      builtAt: new Date().toISOString(),
      apiBase: apiBase || null,
      entry: script,
      views: 9,
      sitemap: true,
      feed: true,
    },
    null,
    2,
  ),
);

console.log(`dist: ${path.relative(root, dist)}`);
console.log(`entry: ${script}`);
for (const item of summary) {
  const kb = (n) => `${(n / 1024).toFixed(2)}KB`;
  console.log(`  ${item.file} ${kb(item.raw)} / gzip ${kb(item.gzip)}`);
}
console.log(`api base: ${apiBase || "(same origin)"}`);
console.log("views: 9 (client-side routes)");
console.log("sitemap: /sitemap.xml");
console.log("feed: /feed.xml");
