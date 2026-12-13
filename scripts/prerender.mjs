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

// ---- entity identity -------------------------------------------------------
// One Person node, referenced by @id from every page, so search engines merge
// "DaZiDian" / "大大大字典" / "DZID" into a single entity instead of treating
// them as three unrelated strings. Social links come from SOCIAL_* env vars with
// a hardcoded fallback, so a fork of this template still emits valid sameAs.
const PERSON_ID = `${siteUrl}/#person`;
const PERSON_NAME = "DaZiDian";
const PERSON_ALIASES = ["大大大字典", "DZID", "Z1D1an", "dazidian"];
const SOCIAL_FALLBACK = [
  "https://github.com/DaZiDian",
  "https://space.bilibili.com/386254163",
  "https://x.com/dazidian",
  "https://t.me/dazidian",
  "https://steamcommunity.com/id/dazidian",
  "https://www.youtube.com/@dazidian",
  "https://www.twitch.tv/dazidian",
  "https://discord.gg/dazidian",
  "https://wpa.qq.com/msgrd?v=3&uin=2489043224&site=qq&menu=yes",
];
const SOCIAL_ENV = [
  process.env.SOCIAL_GITHUB,
  process.env.SOCIAL_BILIBILI,
  process.env.SOCIAL_X,
  process.env.SOCIAL_TELEGRAM,
  process.env.SOCIAL_STEAM,
  process.env.SOCIAL_YOUTUBE,
  process.env.SOCIAL_TWITCH,
  process.env.SOCIAL_DISCORD,
  process.env.SOCIAL_QQ,
].filter(Boolean);
const PERSON_SAME_AS = [...new Set([...SOCIAL_FALLBACK, ...SOCIAL_ENV])];
const PERSON = {
  "@type": "Person",
  "@id": PERSON_ID,
  name: PERSON_NAME,
  alternateName: PERSON_ALIASES,
  url: `${siteUrl}/`,
  image: `${siteUrl}/img/LOGO.jpg`,
  jobTitle: "网络安全 / Minecraft 服务端 / 全栈",
  description:
    "SDCIT 网络安全技术专业；专注渗透测试、防火墙、数据恢复与服务器运维；Minecraft 开发者（Folia / Velocity），DarkStation 联合创始人兼 CEO；微软学生大使。",
  address: { "@type": "PostalAddress", addressLocality: "青岛", addressRegion: "山东", addressCountry: "CN" },
  sameAs: PERSON_SAME_AS,
};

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
  renderMarkdown = (md) => marked.parse(String(md || ""), { gfm: true, breaks: true });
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
    <!-- 100% privacy-first analytics -->
    <script data-collect-dnt="true" data-mode="hash" async src="https://scripts.simpleanalyticscdn.com/latest.js" data-detect-404="true"></script>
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
    author: { "@id": PERSON_ID, "@type": "Person", name: PERSON_NAME, alternateName: PERSON_ALIASES, url: `${siteUrl}/` },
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

// ---- static pages for about / collections (crawlable content, not just the SPA) ----
const extraPages = [];

const aboutHtml = pageShell({
  title: `关于 DaZiDian（大大大字典） — ${SITE_NAME}`,
  description: "DaZiDian，网名大大大字典（DZID），SDCIT 网络安全技术专业学生，做渗透测试、防火墙、数据恢复与服务器运维；Minecraft 服务端开发者，DarkStation 联合创始人兼 CEO。",
  canonical: abs("/about/"),
  ogType: "profile",
  jsonLd: {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    name: "关于 DaZiDian（大大大字典）",
    url: abs("/about/"),
    mainEntity: PERSON,
  },
  body: `
      <h1>关于 DaZiDian（大大大字典）</h1>
      <div class="meta"><span>QINGDAO, CN</span><span>SDCIT 网络安全技术专业</span><span>19 y.o.</span></div>
      <article>
        <p>我是 <strong>DaZiDian</strong>，网名 <strong>大大大字典</strong>，也被叫作 <strong>DZID</strong>。一个在青岛长大的 19 岁青年，正在把好奇心拆成可以运行的系统。</p>
        <h2>我在做什么</h2>
        <p>🏫 Currently studying at SDCIT, majoring in Network Security Technology. SDCIT 在校生，主修网络安全技术。</p>
        <p>🛡️ Focused on cybersecurity, penetration testing, firewall, data recovery, and server O&amp;M. 专注于网络安全、渗透测试、防火墙、数据恢复及服务器运维。</p>
        <p>⛏️ A Minecraft Developer, deeply involved in TMC. Familiar with Folia, Velocity; Co-Founder and CEO of DarkStation. 深耕技术生存（生电），熟悉 Folia、Velocity 等高并发架构，DarkStation 联合创始人兼首席执行官。</p>
        <p>🌟 Microsoft Student Ambassador. Dedicated to AI, Big Data, and AR assistive software. 微软学生大使，致力于 AI、大数据及 AR 辅助软件系统的开发。</p>
        <p>🎮 Love Minecraft, FPS, sandbox games, and Goose Goose Duck. 热爱 Minecraft、FPS、沙盒游戏以及与社区朋友开黑 Goose Goose Duck。</p>
        <h2>这个站点</h2>
        <p>这里是「生存日志」：技术笔记、CTF WriteUp、作品与收藏集。站点自 2007 年的 DarkStation 时代一路迭代到今天的 v2.0.0，前端用 React + Vite 复刻早期原型，接口跑在 Vercel Functions 与 Prisma Postgres 上。</p>
        <h2>找我</h2>
        <p>下面这些账号都是同一个人：<strong>DaZiDian</strong>、<strong>大大大字典</strong>、<strong>DZID</strong>，头像与简介一致，可以互相印证。</p>
        <ul>
          <li>GitHub：<a href="https://github.com/DaZiDian" rel="me">github.com/DaZiDian</a></li>
          <li>Bilibili：<a href="https://space.bilibili.com/386254163" rel="me">space.bilibili.com/386254163</a></li>
          <li>Telegram：<a href="https://t.me/dazidian" rel="me">t.me/dazidian</a></li>
          <li>X：<a href="https://x.com/dazidian" rel="me">x.com/dazidian</a></li>
          <li>Steam：<a href="https://steamcommunity.com/id/dazidian" rel="me">steamcommunity.com/id/dazidian</a></li>
          <li>YouTube：<a href="https://www.youtube.com/@dazidian" rel="me">youtube.com/@dazidian</a></li>
          <li>Twitch：<a href="https://www.twitch.tv/dazidian" rel="me">twitch.tv/dazidian</a></li>
          <li>Discord：<a href="https://discord.gg/dazidian" rel="me">discord.gg/dazidian</a></li>
          <li>QQ：<a href="https://wpa.qq.com/msgrd?v=3&amp;uin=2489043224&amp;site=qq&amp;menu=yes" rel="me">2489043224</a></li>
          <li>邮箱：<a href="mailto:dazidian@vip.qq.com">dazidian@vip.qq.com</a></li>
        </ul>
      </article>
      <a class="back" href="/">回到主页（交互版）</a>`,
});
fs.mkdirSync(path.join(dist, "about"), { recursive: true });
fs.writeFileSync(path.join(dist, "about", "index.html"), aboutHtml);
extraPages.push({ path: "/about/", date: "2026-12-06", priority: "0.7" });

const collectionsPath = path.join(root, "data", "collections.json");
if (fs.existsSync(collectionsPath)) {
  const collections = JSON.parse(fs.readFileSync(collectionsPath, "utf8"));
  const cats = Array.isArray(collections) ? [] : collections.categories || [];
  const photos = cats.flatMap((cat) => (cat.photos || []).map((photo) => ({ ...photo, category: cat.name || cat.slug })));
  const images = photos.map((photo) => ({
    "@type": "ImageObject",
    contentUrl: abs(photo.src || ""),
    name: photo.title,
    description: photo.note || "",
    datePublished: String(photo.date || "").replace(/\./g, "-"),
  }));
  const body = `
      <h1>收藏集</h1>
      <div class="meta"><span>${photos.length} 张</span><span>${cats.length} 个分类</span><span>持续更新</span></div>
      <article>
        <p>日常拍下的片段：城市、海岸、建筑与日常。按分类整理，点击标题可回到交互版查看大图与 EXIF。</p>
        ${cats
          .map(
            (cat) => `
        <h2>${esc(cat.name || cat.slug)}（${(cat.photos || []).length}）</h2>
        <ul>
          ${(cat.photos || [])
            .map(
              (photo) =>
                `<li><a href="/#/collections">${esc(photo.title)}</a> — ${esc(String(photo.date || "").replace(/\./g, "-"))}${photo.note ? `，${esc(photo.note)}` : ""}</li>`,
            )
            .join("\n          ")}
        </ul>`,
          )
          .join("\n")}
      </article>
      <a class="back" href="/#/collections">在交互版里查看大图</a>`;
  const html = pageShell({
    title: `收藏集 — ${SITE_NAME}`,
    description: `DaZiDian 的收藏集：${photos.length} 张照片，${cats.map((c) => c.name || c.slug).join("、")}。`,
    canonical: abs("/collections/"),
    ogType: "website",
    body,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "ImageGallery",
      name: "收藏集 — DaZiDian's Blog",
      url: abs("/collections/"),
      numberOfItems: photos.length,
      image: images.slice(0, 24),
    },
  });
  fs.mkdirSync(path.join(dist, "collections"), { recursive: true });
  fs.writeFileSync(path.join(dist, "collections", "index.html"), html);
  extraPages.push({ path: "/collections/", date: "2026-12-06", priority: "0.6" });
}

// ---- /works/ and /diary/ (structure mirrored from the SPA, links point at real pages) ----
const staticPagesPath = path.join(root, "data", "static-pages.json");
if (fs.existsSync(staticPagesPath)) {
  const extra = JSON.parse(fs.readFileSync(staticPagesPath, "utf8"));

  const works = extra.works || [];
  if (works.length) {
    const body = `
      <h1>个人作品</h1>
      <div class="meta"><span>${works.length} 个项目</span><span>${works.filter((w) => w.status === "ACTIVE" || w.status === "OPEN").length} 个已发布</span><span>持续更新</span></div>
      <article>
        <p>不再跳转 GitHub。这里保留每个项目的来路、状态和可以继续拆下去的部分；每个项目都记录背景、技术选择、当前状态和下一步。</p>
        ${works
          .map(
            (work) => `
        <h2>${esc(work.no)} / ${esc(work.name)} <small style="color:#8ea084;font-size:14px">${esc(work.status)}</small></h2>
        <p>${esc(work.desc)}</p>
        <p style="color:#8ea084;font-size:14px">${esc((work.tags || []).join(" · "))} · <a href="${esc(work.url)}" rel="noopener">查看仓库</a></p>`,
          )
          .join("\n")}
      </article>
      <a class="back" href="/#/works">在交互版里查看</a>`;
    const html = pageShell({
      title: `个人作品 — ${SITE_NAME}`,
      description: "DaZiDian（大大大字典）的开源项目：StarWave-Dark、Z1D1anSFW、getMinecraftPython、LinHexShell、DFC、zh_CN_NeoForgeDocumentation。",
      canonical: abs("/works/"),
      ogType: "website",
      body,
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: `个人作品 — ${SITE_NAME}`,
        url: abs("/works/"),
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: works.length,
          itemListElement: works.map((work, index) => ({
            "@type": "ListItem",
            position: index + 1,
            item: {
              "@type": "SoftwareSourceCode",
              name: work.name,
              description: work.desc,
              codeRepository: work.url,
              programmingLanguage: (work.tags || [])[0],
            },
          })),
        },
      },
    });
    fs.mkdirSync(path.join(dist, "works"), { recursive: true });
    fs.writeFileSync(path.join(dist, "works", "index.html"), html);
    extraPages.push({ path: "/works/", date: "2026-12-06", priority: "0.7" });
  }

  const diary = extra.diary || [];
  if (diary.length) {
    const body = `
      <h1>日志</h1>
      <div class="meta"><span>${diary.length} 条</span><span>随笔 / 诗 / 项目</span><span>持续更新</span></div>
      <article>
        <p>技术之外的记录：一段没写完的话、一次受挫之后的诗、十九岁生日当天的一句话。</p>
        <ul>
          ${diary
            .map(
              (entry) =>
                `<li><a href="/posts/${encodeURIComponent(entry.slug)}/">${esc(entry.title)}</a> — ${esc(entry.date)}，${esc((entry.tags || []).join(" / "))}<br /><span style="color:#8ea084">${esc(entry.desc)}</span></li>`,
            )
            .join("\n          ")}
        </ul>
      </article>
      <a class="back" href="/#/diary">在交互版里查看</a>`;
    const html = pageShell({
      title: `日志 — ${SITE_NAME}`,
      description: "DaZiDian 的日志：随笔、诗与项目记录。",
      canonical: abs("/diary/"),
      ogType: "website",
      body,
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: `日志 — ${SITE_NAME}`,
        url: abs("/diary/"),
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: diary.length,
          itemListElement: diary.map((entry, index) => ({
            "@type": "ListItem",
            position: index + 1,
            url: abs(`/posts/${encodeURIComponent(entry.slug)}/`),
            name: entry.title,
          })),
        },
      },
    });
    fs.mkdirSync(path.join(dist, "diary"), { recursive: true });
    fs.writeFileSync(path.join(dist, "diary", "index.html"), html);
    extraPages.push({ path: "/diary/", date: "2026-12-06", priority: "0.6" });
  }

  const friendsPath = path.join(root, "data", "friends-public.json");
  if (fs.existsSync(friendsPath)) {
    const friends = (JSON.parse(fs.readFileSync(friendsPath, "utf8")).friends || []).filter((f) => f.url);
    const body = `
      <h1>友情链接</h1>
      <div class="meta"><span>${friends.length} 位朋友</span><span>排名不分先后</span><span>持续更新</span></div>
      <article>
        <p>旧日朋友岂能相忘，友谊地久天长。想交换友链，可在交互版友链页申请，或直接发邮件。</p>
        <ul>
          ${friends
            .map(
              (friend) =>
                `<li><a href="${esc(friend.url)}" rel="noopener">${esc(friend.name)}</a> — ${esc(friend.url)}${friend.desc ? `，${esc(friend.desc)}` : ""}</li>`,
            )
            .join("\n          ")}
        </ul>
      </article>
      <a class="back" href="/#/friends">在交互版里查看</a>`;
    const html = pageShell({
      title: `友情链接 — ${SITE_NAME}`,
      description: `DaZiDian 的友链：${friends.map((f) => f.name).join("、")}。`,
      canonical: abs("/friends/"),
      ogType: "website",
      body,
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: `友情链接 — ${SITE_NAME}`,
        url: abs("/friends/"),
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: friends.length,
          itemListElement: friends.map((friend, index) => ({
            "@type": "ListItem",
            position: index + 1,
            url: friend.url,
            name: friend.name,
          })),
        },
      },
    });
    fs.mkdirSync(path.join(dist, "friends"), { recursive: true });
    fs.writeFileSync(path.join(dist, "friends", "index.html"), html);
    extraPages.push({ path: "/friends/", date: "2026-12-06", priority: "0.5" });
  }
}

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
${extraPages
  .map(
    (page) =>
      `  <url><loc>${esc(abs(page.path))}</loc><lastmod>${esc(page.date)}</lastmod><changefreq>weekly</changefreq><priority>${page.priority}</priority></url>`,
  )
  .join("\n")}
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
  `prerender: ${posts.length} feed items, ${postPages.length} post pages, ${extraPages.length} static pages, ${posts.length + 4 + extraPages.length} sitemap urls`,
);
