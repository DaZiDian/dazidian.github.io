import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const root = resolve(process.cwd());
const src = JSON.parse(readFileSync(resolve(root, "data/posts.json"), "utf8"));
const list = (Array.isArray(src) ? src : src.posts || []).map((p) => ({
  id: p.id,
  slug: p.slug,
  title: p.title,
  date: p.date,
  updated: p.updated || p.date,
  tags: p.tags || [],
  status: p.status || "published",
  kind: p.kind || "blog",
  read: p.read || 0,
  excerpt: String(p.excerpt || "").slice(0, 240),
}));

const out = resolve(root, "api/_lib/posts-index.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(list, null, 0) + "\n", "utf8");
console.log(`posts-index.json: ${list.length} posts, ${(JSON.stringify(list).length / 1024).toFixed(1)} KB`);
