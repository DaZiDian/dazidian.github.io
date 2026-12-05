// Post-build step: generate the static files that live next to the SPA bundle
// (robots.txt, sitemap.xml, feed.xml). The site itself is a single-page app that
// mirrors the visual prototype in mockups/v2 one-to-one, so there is no article
// detail route to prerender; everything ships from apps/web/dist/index.html.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "apps", "web", "dist");
const siteUrl = (process.env.SITE_URL || "https://dz1d.vip").replace(/\/+$/, "");

// Content now lives in data/posts.json (synced from https://dz1d.vip/api/blog by
// scripts/sync-content.mjs); fall back to the prototype data when it is absent.
const syncedPath = path.join(root, "data", "posts.json");
let data;
if (fs.existsSync(syncedPath)) {
  data = { posts: JSON.parse(fs.readFileSync(syncedPath, "utf8")) };
} else {
  const raw = fs.readFileSync(path.join(root, "..", "mockups", "v2", "data", "content.js"), "utf8");
  data = JSON.parse(
    raw.trim().replace(/^window\.V2_DATA\s*=\s*/, "").replace(/;\s*$/, ""),
  );
}

const posts = (data.posts || [])
  .filter((post) => post.status === "published" || !post.status)
  .sort((a, b) => String(b.date).localeCompare(String(a.date)));

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]
  ));

const abs = (value) => `${siteUrl}${value}`;
const blogUrl = abs("/#/blog");

const rssDate = (date) => {
  const parsed = new Date(`${date}T00:00:00+08:00`);
  return Number.isNaN(parsed.getTime()) ? new Date().toUTCString() : parsed.toUTCString();
};

const items = posts
  .map(
    (post) => `    <item>
      <title>${esc(post.title)}</title>
      <link>${esc(abs(`/#/blog/${encodeURIComponent(post.slug)}`))}</link>
      <guid isPermaLink="false">dazidian-blog:${esc(post.slug)}</guid>
      <pubDate>${rssDate(post.date)}</pubDate>
      <description>${esc(post.excerpt)}</description>
      ${(post.tags || []).map((tag) => `<category>${esc(tag)}</category>`).join("")}
    </item>`,
  )
  .join("\n");

const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>DaZiDian's Blog</title>
    <link>${esc(blogUrl)}</link>
    <description>DaZiDian 的技术笔记、拆解记录与长期档案。</description>
    <language>zh-CN</language>
    <copyright>©DaZiDian &amp; DarkStation 2007-present</copyright>
    <lastBuildDate>${posts[0] ? rssDate(posts[0].date) : new Date().toUTCString()}</lastBuildDate>
    <atom:link href="${siteUrl}/feed.xml" rel="self" type="application/rss+xml"/>
${items}
  </channel>
</rss>
`;

const views = ["home", "diary", "blog", "works", "collections", "guestbook", "friends", "shop", "about"];
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${esc(siteUrl)}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>
${views
  .slice(1)
  .map((view) => `  <url><loc>${esc(`${siteUrl}/#/${view}`)}</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>`)
  .join("\n")}
</urlset>
`;

const robots = `User-agent: *
Allow: /

Sitemap: ${siteUrl}/sitemap.xml
`;

fs.writeFileSync(path.join(dist, "feed.xml"), feed);
fs.writeFileSync(path.join(dist, "sitemap.xml"), sitemap);
fs.writeFileSync(path.join(dist, "robots.txt"), robots);

console.log(`prerender: ${posts.length} feed items, ${views.length} sitemap urls`);
