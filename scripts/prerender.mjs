// Post-build step: generate the static files that live next to the SPA bundle
// (robots.txt, sitemap.xml, feed.xml) plus a crawlable static page per article
// under /posts/<slug>/. The SPA itself mirrors the prototype one-to-one and keeps
// hash routing, so these static pages are what search engines index for content.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "apps", "web", "dist");
const siteUrl = (process.env.SITE_URL || "https://dz1d.vip").replace(/\/+$/, "");
const SITE_NAME = "DaZiDian's Blog";
const SITE_TAGLINE = "春風若有憐花意，可否許我再少年？";
const SITE_DESC = "DaZiDian（大大大字典）的个人技术博客：网络安全、系统与运维笔记，以及作品集、收藏集、留言板与友链。";

// Content lives in data/posts.json (synced from the API); fall back to the prototype.
const syncedPath = path.join(root, "data", "posts.json");
let data;
if (fs.existsSync(syncedPath)) {
  data = { posts: JSON.parse(fs.readFileSync(syncedPath, "utf8")) };
} else {
  const raw = fs.readFileSync(path.join(root, "..", "mockups", "v2", "data", "content.js"), "utf8");
  data = JSON.parse(raw.trim().replace(/^window\.V2_DATA\s*=\s*/, "").replace(/;\s*$/, ""));
}

const posts = (data.posts || [])
  .filter((post) => post.status === "published" || !post.status)
  .sort((a, b) => String(b.date).localeCompare(String(a.date)));

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]
  ));

const abs = (value) => `${siteUrl}${value}`;
const postUrl = (slug) => abs(`/posts/${encodeURIComponent(slug)}/`);
const blogUrl = abs("/");

const rssDate = (date) => {
  const parsed = new Date(`${date}T00:00:00+08:00`);
  return Number.isNaN(parsed.getTime()) ? new Date().toUTCString() : parsed.toUTCString();
};

// marked comes from apps/web (the SPA owns the renderer dependency).
let renderMarkdown = null;
try {
  const require = createRequire(path.join(root, "apps", "web", "package.json"));
  const markedEntry = require.resolve("marked");
  const { marked } = await import(pathToFileURL(markedEntry).href);
  renderMarkdown = (md) => marked.parse(String(md || ""), { gfm: true, breaks: false });
} catch (error) {
  console.warn(`prerender: marked unavailable (${error.message}), falling back to <pre>`);
  renderMarkdown = (md) => `<pre>${esc(md)}</pre>`;
}

const readMinutes = (post) => Number(post.read) || Math.max(1, Math.round(String(post.content || "").length / 500));

const pageShell = ({ title, description, canonical, body, jsonLd, ogType = "article" }) => `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}" />
    <meta name="author" content="DaZiDian" />
    <meta name="keywords" content="DaZiDian,大大大字典,网络安全,Minecraft,技术博客,CTF,WriteUp" />
    <link rel="canonical" href="${esc(canonical)}" />
    <link rel="icon" href="/img/LOGO.jpg" type="image/jpeg" />
    <meta property="og:type" content="${ogType}" />
    <meta property="og:site_name" content="${esc(`${SITE_NAME} — ${SITE_TAGLINE}`)}" />
    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:url" content="${esc(canonical)}" />
    <meta property="og:image" content="${siteUrl}/img/LOGO.jpg" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:image" content="${siteUrl}/img/LOGO.jpg" />
    <link rel="alternate" type="application/rss+xml" title="DaZiDian's Blog RSS" href="/feed.xml" />
    ${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>` : ""}
    <style>
      :root { color-scheme: dark; }
      * { box-sizing: border-box; }
      body { margin: 0; background: #0c100d; color: #dfe6d8; font: 16px/1.85 "Noto Sans SC", system-ui, -apple-system, sans-serif; }
      .wrap { max-width: 760px; margin: 0 auto; padding: 40px 22px 96px; }
      .crumbs { font-size: 12px; letter-spacing: .14em; text-transform: uppercase; color: #8ea084; }
      .crumbs a { color: inherit; }
      h1 { font-size: 32px; line-height: 1.3; margin: 18px 0 10px; color: #f2f5ee; }
      .meta { font-size: 13px; color: #8ea084; border-bottom: 1px solid #26311f; padding-bottom: 16px; }
      .meta span + span::before { content: " / "; margin: 0 8px; color: #4b5a43; }
      article { margin-top: 26px; font-size: 16.5px; }
      article h2, article h3 { color: #eaf0e2; margin: 34px 0 12px; line-height: 1.35; }
      article h2 { font-size: 24px; }
      article h3 { font-size: 19px; }
      article p { margin: 14px 0; }
      article a { color: #9fe870; }
      article img { max-width: 100%; height: auto; border: 1px solid #26311f; }
      article code { background: #141a12; border: 1px solid #26311f; padding: 1px 5px; border-radius: 4px; font-size: .9em; }
      article pre { background: #11160f; border: 1px solid #26311f; padding: 14px; overflow: auto; }
      article pre code { background: none; border: 0; padding: 0; }
      article blockquote { margin: 18px 0; padding: 10px 16px; border-left: 3px solid #4c6b3a; color: #b9c7b0; background: #11160f; }
      article table { width: 100%; border-collapse: collapse; font-size: 14px; }
      article th, article td { border: 1px solid #26311f; padding: 7px 10px; text-align: left; }
      .nav { display: flex; justify-content: space-between; gap: 16px; margin-top: 48px; padding-top: 20px; border-top: 1px solid #26311f; font-size: 14px; }
      .nav a { color: #9fe870; text-decoration: none; max-width: 48%; }
      .back { display: inline-block; margin-top: 40px; padding: 10px 18px; border: 1px solid #4c6b3a; color: #9fe870; text-decoration: none; }
    </style>
  </head>
  <body>
    <div class="wrap">
      <div class="crumbs"><a href="/">DaZiDian's Blog</a> / 博客</div>
      ${body}
    </div>
  </body>
</html>
`;

const postPages = [];
posts.forEach((post, index) => {
  const url = postUrl(post.slug);
  const newer = posts[index - 1];
  const older = posts[index + 1];
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.excerpt || SITE_DESC,
    url,
    mainEntityOfPage: url,
    datePublished: `${post.date}T00:00:00+08:00`,
    dateModified: `${post.updated || post.date}T00:00:00+08:00`,
    inLanguage: "zh-CN",
    keywords: (post.tags || []).join(","),
    articleSection: post.tags?.[0] || "Notes",
    author: { "@type": "Person", name: "DaZiDian", alternateName: ["大大大字典"], url: `${siteUrl}/` },
    publisher: { "@type": "Organization", name: SITE_NAME, logo: { "@type": "ImageObject", url: `${siteUrl}/img/LOGO.jpg` } },
    image: `${siteUrl}/img/LOGO.jpg`,
  };
  const body = `
      <article>
        <h1>${esc(post.title)}</h1>
        <div class="meta">
          <span>${esc(post.date)}</span>
          <span>${readMinutes(post)} 分钟阅读</span>
          ${(post.tags || []).length ? `<span>${esc((post.tags || []).join(" / "))}</span>` : ""}
        </div>
        ${renderMarkdown(post.content)}
      </article>
      <div class="nav">
        ${newer ? `<a href="/posts/${encodeURIComponent(newer.slug)}/">← ${esc(newer.title)}</a>` : "<span></span>"}
        ${older ? `<a href="/posts/${encodeURIComponent(older.slug)}/">${esc(older.title)} →</a>` : "<span></span>"}
      </div>
      <a class="back" href="/">回到主页（交互版）</a>`;

  const html = pageShell({
    title: `${post.title} — ${SITE_NAME}`,
    description: post.excerpt || SITE_DESC,
    canonical: url,
    body,
    jsonLd,
  });
  const dir = path.join(dist, "posts", post.slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), html);
  postPages.push({ slug: post.slug, date: post.updated || post.date, title: post.title });
});

// Index for /posts/ so the directory itself is crawlable.
const postsIndex = pageShell({
  title: `全部文章 — ${SITE_NAME}`,
  description: SITE_DESC,
  canonical: abs("/posts/"),
  ogType: "website",
  body: `
      <h1>全部文章</h1>
      <div class="meta"><span>${posts.length} 篇</span><span>按时间倒序</span></div>
      <article>
        <ul>
          ${posts
            .map(
              (post) =>
                `<li><a href="/posts/${encodeURIComponent(post.slug)}/">${esc(post.title)}</a> — ${esc(post.date)}</li>`,
            )
            .join("\n          ")}
        </ul>
      </article>
      <a class="back" href="/">回到主页（交互版）</a>`,
  jsonLd: {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: `全部文章 — ${SITE_NAME}`,
    url: abs("/posts/"),
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: abs("/") },
  },
});
fs.mkdirSync(path.join(dist, "posts"), { recursive: true });
fs.writeFileSync(path.join(dist, "posts", "index.html"), postsIndex);

const items = posts
  .map(
    (post) => `    <item>
      <title>${esc(post.title)}</title>
      <link>${esc(postUrl(post.slug))}</link>
      <guid isPermaLink="true">${esc(postUrl(post.slug))}</guid>
      <pubDate>${rssDate(post.date)}</pubDate>
      <description>${esc(post.excerpt)}</description>
      ${(post.tags || []).map((tag) => `<category>${esc(tag)}</category>`).join("")}
    </item>`,
  )
  .join("\n");

const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${SITE_NAME}</title>
    <link>${esc(blogUrl)}</link>
    <description>${esc(SITE_DESC)}</description>
    <language>zh-CN</language>
    <copyright>©DaZiDian &amp; DarkStation 2007-present</copyright>
    <lastBuildDate>${posts[0] ? rssDate(posts[0].date) : new Date().toUTCString()}</lastBuildDate>
    <atom:link href="${siteUrl}/feed.xml" rel="self" type="application/rss+xml"/>
${items}
  </channel>
</rss>
`;

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${esc(siteUrl)}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>
  <url><loc>${esc(abs("/posts/"))}</loc><changefreq>weekly</changefreq><priority>0.9</priority></url>
${postPages
  .map(
    (page) =>
      `  <url><loc>${esc(postUrl(page.slug))}</loc><lastmod>${esc(page.date)}</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>`,
  )
  .join("\n")}
  <url><loc>${esc(abs("/privacy.html"))}</loc><changefreq>yearly</changefreq><priority>0.3</priority></url>
  <url><loc>${esc(abs("/terms.html"))}</loc><changefreq>yearly</changefreq><priority>0.3</priority></url>
</urlset>
`;

const robots = `User-agent: *
Allow: /
Disallow: /api/
Disallow: /admin.html
Disallow: /dashboard.html

Sitemap: ${siteUrl}/sitemap.xml
`;

fs.writeFileSync(path.join(dist, "feed.xml"), feed);
fs.writeFileSync(path.join(dist, "sitemap.xml"), sitemap);
fs.writeFileSync(path.join(dist, "robots.txt"), robots);

console.log(
  `prerender: ${posts.length} feed items, ${postPages.length} post pages, ${posts.length + 4} sitemap urls`,
);
