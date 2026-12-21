// Ported from mockups/v2/app.js. The prototype drives the DOM directly, so the
// React tree only renders markup; this module owns routing, theme, language,
// player, modals, boot sequence and the transition effects.
/* eslint-disable */
// @ts-nocheck
import { DATA as MOCK_DATA } from "./data";
import { marked } from "marked";

/* 与 v1.4.0 的编辑器保持一致：GFM + 单换行即 <br>，
   否则正文里逐行写的短句会被合并成一整段。 */
marked.setOptions({ gfm: true, breaks: true });
import { initGallery } from "./gallery";
import { AuthError, authMode, apiForgot, apiMe, apiRegister, apiResendVerify, apiSignIn, apiTwoFAStatus, apiTwoFASetup, apiTwoFAEnable, apiTwoFADisable, apiTwoFAVerify, demoSignIn, readAuth, writeAuth } from "./authClient";
import { fetchFriends, fetchFriendsHealth, fetchMessages, fetchLikeState, toggleLike, submitFriendApplication, claimFriend, postMessage, type SiteMessage, type FriendHealthReport } from "./site";
import { applySiteConfig, loadSiteConfig } from "./siteConfig";

(window as any).V2_DATA = MOCK_DATA;

let started = false;

/* ---------- tech stack icons (restored from the v1.4.0 design) ---------- */
const TECH_ICONS = {
  "Rust": "rust",
  "Go": "go",
  "Java": "java",
  "TypeScript": "typescript",
  "React": "react",
  "C / C++": "cpp",
  "C#": "csharp",
  "Python": "python",
  "ArkTS": "arkts",
  "Kotlin": "kotlin",
  "DeepSeek Harness": "deepseek",
  "Claude Code": "claude",
  "Codex": "codex",
  "VS Code": "vscode",
  "ComfyUI": "comfyui",
  "Git": "git",
  "Docker": "docker",
  "JetBrains": "jetbrains",
  "Windows": "windows",
  "Linux": "linux",
  "Kali": "kali",
  "Cloudflare": "cloudflare",
  "Postgres": "postgres"
};

function decorateTechChips() {
  document.querySelectorAll(".chip").forEach((el) => {
    if (el.classList.contains("tech-chip")) return;
    const name = (el.textContent || "").trim();
    const icon = TECH_ICONS[name];
    if (!icon) return;
    el.classList.add("tech-chip");
    const img = document.createElement("img");
    img.className = "tech-logo";
    img.src = `/assets/tech/${icon}.svg`;
    img.alt = "";
    img.loading = "lazy";
    el.prepend(img);
  });
}

function siteName(): string {
  const w = window as Window & { V2_SITE_NAME?: string };
  return w.V2_SITE_NAME || "DaZiDian's Blog";
}

function syncDocTitle() {
  const home = !location.hash || location.hash === "#/" || location.hash.startsWith("#/?");
  const full = siteName();
  if (home) {
    if (document.title !== full) document.title = full;
    return;
  }
  const head = document.title.split(" — ")[0] || "DaZiDian";
  const next = `${head} — DaZiDian's Blog`;
  if (document.title !== next && head !== "DaZiDian's Blog") document.title = next;
}

export function startMock() {
  if (started) return;
  started = true;
  // HMR re-evaluates this module and React re-runs the mount effect; keep the
  // DOM and its listeners single-instance across those refreshes.
  if ((window as any).__v2_started) return;
  (window as any).__v2_started = true;
  run();
}

function run() {
  "use strict";

  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  window.addEventListener("load", () => window.scrollTo(0, 0));
  const root = document.documentElement;
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];
  const store = {
    get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} }
  };
  const panel = $("#mobilePanel");
  const menuBtn = $('[data-action="menu"]');
  const getAuth = () => readAuth();
  const setAuth = auth => writeAuth(auth);

  /* ---------- article reader (live content archive) ---------- */
  let postLikeState: { counts: Record<string, number>; mine: Set<string> } | null = null;
  async function ensurePostLikes() {
    if (postLikeState) return;
    try {
      const st = await fetchLikeState("post");
      postLikeState = { counts: st.counts, mine: new Set(st.mine) };
    } catch {
      postLikeState = { counts: {}, mine: new Set() };
    }
  }
  function paintPostLike(btn: Element | null, slug: string) {
    if (!btn || !postLikeState) return;
    const on = postLikeState.mine.has(slug);
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    const n = btn.querySelector("[data-like-count]");
    if (n) n.textContent = String(postLikeState.counts[slug] || 0);
  }
  let articleView = document.getElementById("view-article");
  if (!articleView) {
  articleView = document.createElement("section");
  articleView.className = "view";
  articleView.id = "view-article";
  articleView.dataset.title = "文章";
  articleView.innerHTML = `
    <div class="reader-layout no-toc" data-reader-layout>
      <aside class="reader-toc" data-reader-toc hidden>
        <div class="toc-head"><span class="toc-title">目录</span><button type="button" class="toc-toggle" data-toc-toggle aria-expanded="true">收起 ▴</button></div>
        <nav class="toc-nav" data-toc-nav aria-label="文章目录"></nav>
      </aside>
      <article class="reader">
      <a class="reader-back" href="#/blog">← 返回博客</a>
      <header class="reader-head">
        <div class="reader-meta"><time data-reader-date></time><span data-reader-kind></span><span data-reader-read></span></div>
        <h1 data-reader-title></h1>
        <p class="reader-excerpt" data-reader-excerpt></p>
        <div class="tag-row" data-reader-tags></div>
        <button class="btn like-btn reader-like" data-reader-like aria-pressed="false" title="喜欢这篇文章"><svg class="icon"><use href="#i-heart"/></svg><span data-like-count>0</span></button>
      </header>
      <div class="md-body" data-reader-body></div>
      <footer class="reader-foot"><a class="reader-back" href="#/blog">← 返回博客</a><button class="reader-top" data-action="top">回到顶部</button></footer>
      </article>
    </div>`;
  $("#app").append(articleView);
  }

  /* ---------- views ---------- */
  const views = $$(".view");
  const navLinks = $$("[data-nav]");
  const names = ["home", "about", "diary", "blog", "works", "collections", "guestbook", "friends", "shop", "article"];
  const RAW_TITLE = / — DaZiDian's Blog.*$/;
const titles = Object.fromEntries(
  views.map((v) => [v.id.replace("view-", ""), (v.dataset.title || "DaZiDian").replace(RAW_TITLE, "") || "DaZiDian"]),
);

  function setView(name, push = true) {    if (!names.includes(name)) name = "home";
    views.forEach(v => v.classList.toggle("is-active", v.id === `view-${name}`));
    const navName = name === "article" ? "blog" : name;
    navLinks.forEach(a => {
      const on = a.dataset.nav === navName;
      a.classList.toggle("active", on);
      a.classList.toggle("on", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    const headEl = document.querySelector(`#view-${name} .page-head h1, #view-${name} .sec-head h1, #view-${name} h1`);
    const rawHead = (headEl?.textContent || titles[name] || "DaZiDian").trim();
    const pageTitle = rawHead.split(" — ")[0].split(/\s{2,}/)[0].trim() || "DaZiDian";
    document.title = name === "home" ? siteName() : `${pageTitle} — DaZiDian's Blog`;
    if (push && location.hash !== `#/${name}`) history.pushState(null, "", `#/${name}`);
    closeMenu();
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    setTimeout(() => { sanitizeText(); setupReveal(); }, 0);
  }

  let compassTimer = null;
  function compassFlash(ms = 280) {
    const el = document.getElementById("compassLoad");
    if (!el) return;
    el.classList.add("on");
    clearTimeout(compassTimer);
    compassTimer = setTimeout(() => el.classList.remove("on"), ms);
  }

  function route() {
    const raw = (location.hash || "#/home").replace(/^#\/?/, "").split("?")[0] || "home";
    const m = raw.match(/^blog\/(.+)$/);
    if (m) {
      let slug = m[1];
      try { slug = decodeURIComponent(slug); } catch {}
      showArticle(slug).catch(() => setView("blog"));
      return;
    }
    setView(raw, false);
    setTimeout(() => applySiteConfig(), 40);
  }
  window.addEventListener("hashchange", route);

  /* ---------- data ---------- */
  const DATA = window.V2_DATA || { posts: [], messages: [], friends: [] };
  const cleanChars = s => String(s ?? "")
    .replace(/[·|\\]/g, " / ")
    .replace(/×/g, "x")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, "-")
    .replace(/…/g, "...")
    .replace(/•/g, "-")
    .replace(/©/g, "(C)")
    .replace(/®/g, "(R)")
    .replace(/™/g, "TM")
    .replace(/¥/g, "CNY ")
    .replace(/↻/g, "R")
    .replace(/(\d)\s*°\s*([NSEW])/g, "$1 $2")
    .replace(/°C/g, " degC")
    .replace(/°/g, "deg");
  const txt = s => cleanChars(s).replace(/\s+/g, " ").trim();
  const esc = s => txt(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const escRaw = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const SYMBOL_RE = /[\u00a9\u00ae\u2122\u00d7\u00a5\u00b7\u2014\u2013\u2022\u00b0\u2026\u201c\u201d\u2018\u2019\u2190\u2192\u2194\u21bb]/g;
function wrapSymbols(root) {
  if (!root) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const p = node.parentElement;
    if (!p || p.closest("pre,code,script,style,textarea,input,.sym")) continue;
    const text = node.nodeValue || "";
    if (!SYMBOL_RE.test(text)) continue; SYMBOL_RE.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    text.replace(SYMBOL_RE, (m, i) => {
      if (i > last) frag.appendChild(document.createTextNode(text.slice(last, i)));
      const span = document.createElement("span");
      span.className = "sym";
      span.textContent = m;
      frag.appendChild(span);
      last = i + m.length;
      return m;
    });
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.replaceWith(frag);
  }
}

(window as any).__wrapSymbols = wrapSymbols;
  function sanitizeText(root = document.body) {
    const skip = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT"]);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(node => {
      const p = node.parentElement;
      if (!p || skip.has(p.tagName) || p.closest(".sym") || p.closest(".md-body") || p.closest(".lyric-lines") || p.closest(".footer-brand") || p.closest("[data-no-cfg]")) return;
      const next = cleanChars(node.nodeValue);
      if (next !== node.nodeValue) node.nodeValue = next;
    });
    wrapSymbols(root);
  }
  const mmdd = d => (d || "").slice(5).replace("-", ".") || "—";
  const readMin = p => p.read || Math.max(3, Math.round((String(p.excerpt || "").length + 120) / 260));
  /* 友链的本地 LOGO / 截图按「站点 host」绑定，而不是按数组下标：
     以前用 FRIEND_MEDIA[i]，删掉一条友链后后面所有人的图和链接会整体错位。 */
  const FRIEND_MEDIA: Record<string, [string | null, string | null]> = {
    "jhl.idv.hk": ["assets/friends/logo-1.png", "assets/friends/shot-1.png"],
    "zhongweb.cn": ["assets/friends/logo-2.png", "assets/friends/shot-2.png"],
    "www.13140120.xyz": ["assets/friends/logo-3.jpg", "assets/friends/shot-3.png"],
    "cncg.me": [null, "assets/friends/shot-4.png"],
    "blog.z0z0r4.top": ["assets/friends/logo-5.png", "assets/friends/shot-5.png"],
    "taoi.me": ["assets/friends/logo-6.png", "assets/friends/shot-6.png"],
    "smallcoral.github.io": ["assets/friends/logo-7.png", "assets/friends/shot-7.png"],
    "5ime.cn": ["assets/friends/logo-8.png", "assets/friends/shot-8.png"]
  };
  const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return String(u || "").replace(/^https?:\/\//, ""); } };
  const safeImg = src => (typeof src === "string" && /^(https?:\/\/|\/|assets\/)/.test(src) ? src : "");
  function friendMedia(f: { url?: string; logo?: string }) {
    const host = hostOf(f.url || "").toLowerCase();
    const local = FRIEND_MEDIA[host] || (Object.entries(FRIEND_MEDIA).find(([key]) => host.endsWith(key))?.[1] ?? [null, null]);
    const remote = safeImg(f.logo || "");
    return [local[0] || remote || null, local[1] || null] as [string | null, string | null];
  }

  const postHref = p => `#/blog/${encodeURIComponent(p.slug)}`;
  const postRow = (p, withExcerpt, withKind) => `
      <a class="post-row" href="${postHref(p)}" data-search-item data-kind="${esc(p.kind || "blog")}"><time>${esc(mmdd(p.date))}</time><div><b>${esc(p.title)}</b>${withExcerpt ? `<p>${esc(p.excerpt)}</p>` : `<span>${esc((p.tags[0] || "NOTE"))} / ${readMin(p)} MIN</span>`}${withExcerpt ? `<span class="tag-row">${withKind ? `<i>${p.kind === "diary" ? "DIARY" : "BLOG"}</i>` : ""}<i>${esc((p.tags[0] || "NOTE").toUpperCase())}</i><i>${readMin(p)} MIN</i></span>` : ""}</div><svg class="icon"><use href="#i-arrow"/></svg></a>`;

  /* ---------- paginated post lists ---------- */
  const PAGE_SIZE = 6;
  const listState = { blog: { page: 1, q: "" }, diary: { page: 1, q: "" } };

  function pagerMarkup(total, page, prefix) {
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (pages <= 1) return "";
    let html = `<button data-page="${prefix}:${page - 1}" ${page <= 1 ? "disabled" : ""} aria-label="上一页">←</button>`;
    for (let i = 1; i <= pages; i++) {
      const near = Math.abs(i - page) <= 1 || i === 1 || i === pages;
      if (!near) {
        if (i === 2 || (i === pages - 1 && Math.abs(i - page) > 1 && i !== pages - 1)) {
          html += `<span>…</span>`;
        }
        continue;
      }
      html += `<button data-page="${prefix}:${i}" class="${i === page ? "on" : ""}" ${i === page ? 'aria-current="page"' : ""}>${i}</button>`;
    }
    html += `<button data-page="${prefix}:${page + 1}" ${page >= pages ? "disabled" : ""} aria-label="下一页">→</button>`;
    return html;
  }

  /**
   * 后台新发布的文章存在服务端；启动时合并进 DATA.posts。
   * 构建时打包的文章仍然保留，接口失败时站点内容不受影响。
   */
  let livePostsLoaded = false;
  async function refreshLivePosts() {
    if (livePostsLoaded) return;
    try {
      const res = await fetch("/api/go/posts", { headers: { accept: "application/json" } });
      if (!res.ok) return;
      const payload = await res.json();
      const list = Array.isArray(payload?.posts) ? payload.posts : [];
      if (!list.length) return;
      livePostsLoaded = true;
      const bySlug = new Map<string, any>(DATA.posts.map(p => [String(p.slug), p]));
      list.forEach((raw: any) => {
        const slug = String(raw?.slug || "").trim();
        if (!slug) return;
        const base = bySlug.get(slug);
        const next = {
          id: base?.id ?? slug,
          slug,
          title: String(raw?.title || base?.title || slug),
          excerpt: String(raw?.excerpt || base?.excerpt || ""),
          date: String(raw?.date || base?.date || ""),
          kind: String(raw?.kind || base?.kind || "blog"),
          tags: Array.isArray(raw?.tags) ? raw.tags : (base?.tags || []),
          read: Number(raw?.read || base?.read || 1),
        };
        if (base) Object.assign(base, next);
        else DATA.posts.push(next as any);
      });
      DATA.posts.sort((a: any, b: any) => String(b.date).localeCompare(String(a.date)));
      renderPostList("blog");
      renderPostList("diary");
    } catch {
      /* 离线或接口未部署时保持打包内容 */
    }
  }

  function renderPostList(kind) {
    const all = DATA.posts.filter(p => (kind === "blog" ? p.kind !== "diary" : p.kind === "diary"));
    const st = listState[kind];
    const q = st.q.trim().toLowerCase();
    const filtered = q ? all.filter(p => (p.title + " " + p.excerpt + " " + (p.tags || []).join(" ")).toLowerCase().includes(q)) : all;
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    st.page = Math.min(Math.max(1, st.page), pages);
    const slice = filtered.slice((st.page - 1) * PAGE_SIZE, st.page * PAGE_SIZE);
    const list = kind === "blog" ? $("#blogPosts") : $("#diaryPosts");
    if (list) list.innerHTML = slice.length ? slice.map(p => postRow(p, true, false)).join("") : `<p class="list-empty">没有匹配的${kind === "blog" ? "文章" : "日志"}。</p>`;
    let pager = $(`#view-${kind} .pagination`);
    if (!pager && list) {
      pager = document.createElement("div");
      pager.className = "pagination";
      list.insertAdjacentElement("afterend", pager);
    }
    if (pager) {
      const markup = pagerMarkup(filtered.length, st.page, kind);
      pager.innerHTML = markup;
      pager.hidden = !markup;
    }
    const counter = $(`#view-${kind} [data-list-total]`);
    if (counter) counter.textContent = `${filtered.length} ${kind === "blog" ? "ARTICLES" : "ENTRIES"}`;
  }

  function bindPagers() {
    $$(".pagination").forEach(pager => {
      pager.addEventListener("click", event => {
        const btn = event.target.closest("button[data-page]");
        if (!btn || btn.disabled) return;
        const [kind, page] = btn.dataset.page.split(":");
        if (!listState[kind]) return;
        listState[kind].page = Number(page);
        renderPostList(kind as "blog" | "diary");
      });
    });
  }


  function renderMessageBars(messages: SiteMessage[]) {
    const bars = document.querySelectorAll(".mini-bars i");
    if (!bars.length) return;
    const stamps = messages.map((m) => String(m.date || "").slice(0, 7)).filter((v) => /^\d{4}-\d{2}$/.test(v)).sort();
    const anchor = stamps.length ? new Date(Number(stamps[stamps.length - 1].slice(0, 4)), Number(stamps[stamps.length - 1].slice(5, 7)) - 1, 1) : new Date();
    const buckets: number[] = [];
    const keys: string[] = [];
    for (let k = bars.length - 1; k >= 0; k -= 1) {
      const d = new Date(anchor.getFullYear(), anchor.getMonth() - k, 1);
      keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
      buckets.push(0);
    }
    messages.forEach((m) => {
      const key = String(m.date || "").slice(0, 7);
      const idx = keys.indexOf(key);
      if (idx >= 0) buckets[idx] += 1;
    });
    const max = Math.max(1, ...buckets);
    bars.forEach((bar, i) => {
      const h = 8 + Math.round((buckets[i] / max) * 84);
      (bar as HTMLElement).style.setProperty("--h", `${h}%`);
      (bar as HTMLElement).title = `${keys[i]} · ${buckets[i]} 条`;
    });
  }
  function renderGuestbook(list) {
    const gl = $("#guestbookList");
    if (!gl) return;
    if (!list.length) {
      gl.innerHTML = `<p class="list-empty">还没有留言，来写第一条吧。</p>`;
      return;
    }
    gl.innerHTML = list.map((m, i) => `
      <article class="guest-card" data-message-id="${esc(m.id || "")}"><div class="pixel-avatar av-${"abcd"[i % 4]}">${esc((m.nickname || "游")[0])}</div><div class="guest-body"><div class="guest-head"><b>${esc(m.nickname)}</b><time>${esc(mmdd(m.date))}</time></div><p>${esc(m.content)}</p><div class="guest-meta"><span>${esc(m.location || "来自 dz1d.vip")}</span><span>${m.status === "pending" ? "审核中" : "已审核"}</span></div></div></article>`).join("");
  }

  function friendCard(f, i) {
    const [logo, shot] = friendMedia(f);
    const initial = esc((f.name || "友")[0]);
    return `<a class="friend-card checking" data-friend-url="${esc(f.url)}" href="${esc(f.url)}" target="_blank" rel="noopener">
        <div class="friend-shot">${shot ? `<img loading="lazy" src="${shot}" alt="${esc(f.name)} 网站预览" onerror="this.remove()">` : `<span class="shot-missing">预览暂缺</span>`}<span class="latency checking" data-latency aria-hidden="true"><i></i><i></i><i></i><i></i></span></div>
        <div class="friend-info">
          <div class="friend-head"><span class="friend-logo">${logo ? `<img loading="lazy" src="${logo}" alt="${esc(f.name)} LOGO" onerror="this.remove()">` : `<b>${initial}</b>`}</span><div class="friend-id"><b>${esc(f.name)}</b><span class="friend-url">${esc(hostOf(f.url))}</span></div></div>
          <p>${esc(f.desc || "一个持续更新的个人站点。")}</p>
          <div class="friend-meta"><span class="dot checking" data-fl-dot></span><span data-fl-state>检测中…</span><span data-fl-code>—</span></div>
        </div>
      </a>`;
  }

  function renderApplications(rows) {
    const table = $("#friends-applications .app-table");
    if (!table) return;
    if (!rows.length) {
      table.innerHTML = `<p class="list-empty">还没有收到友链申请。</p>`;
      return;
    }
    table.innerHTML = rows.slice(0, 5).map(a => `
      <div class="app-row"><b>${esc(a.name)}</b><span>${esc(hostOf(a.url))}</span><span class="badge-mini ${a.status === "approved" ? "" : "warn"}">${a.status === "approved" ? "已通过" : a.status === "rejected" ? "已拒绝" : "审核中"}</span><time>${esc(mmdd(a.date))}</time></div>`).join("");
  }

  /* ---------- friend link health (ping / status) ---------- */
  let healthReport: FriendHealthReport | null = null;
  let healthFetchedAt = 0;

  function pingTier(ms: number): "ok" | "warn" | "bad" {
    if (ms < 300) return "ok";
    if (ms < 1200) return "warn";
    return "bad";
  }

  function shortReason(status: number, error?: string): string {
    if (status > 0) return "HTTP " + status;
    const e = (error || "").toLowerCase();
    if (e.includes("deadline") || e.includes("timeout")) return "TIMEOUT";
    if (e.includes("tls")) return "TLS 错误";
    if (e.includes("no such host") || e.includes("dns")) return "DNS 失败";
    if (e.includes("refused")) return "连接被拒";
    return "不可达";
  }

  function paintFriendHealth(report: FriendHealthReport | null) {
    healthReport = report;
    healthFetchedAt = Date.now();
    const byUrl = new Map<string, any>();
    (report?.items || []).forEach((it: any) => byUrl.set(it.url, it));

    $$(".friend-card").forEach(card => {
      const url = card.getAttribute("data-friend-url") || "";
      const it: any = byUrl.get(url);
      const ping = card.querySelector("[data-latency]") as HTMLElement | null;
      const dot = card.querySelector("[data-fl-dot]") as HTMLElement | null;
      const state = card.querySelector("[data-fl-state]") as HTMLElement | null;
      const code = card.querySelector("[data-fl-code]") as HTMLElement | null;
      card.classList.remove("checking");
      if (!it) {
        card.dataset.health = "unknown";
        if (dot) dot.className = "dot";
        if (state) state.textContent = "未检测";
        if (code) code.textContent = "—";
        if (ping) ping.className = "latency";
        return;
      }
      const tier = it.ok ? pingTier(it.latency_ms || 0) : "bad";
      card.dataset.health = tier;
      if (dot) dot.className = "dot " + tier;
      if (state) {
        state.textContent = it.ok ? it.latency_ms + " ms" : "不可达";
      }
      if (code) {
        code.textContent = it.ok ? "HTTP " + it.status : shortReason(it.status, it.error);
        code.title = it.error || "";
      }
      if (ping) {
        ping.className = "latency " + tier;
        const bars = it.ok ? (it.latency_ms < 300 ? 4 : it.latency_ms < 700 ? 3 : it.latency_ms < 1200 ? 2 : 1) : 0;
        ping.querySelectorAll("i").forEach((b, i) => b.classList.toggle("on", i < bars));
        ping.title = it.ok ? it.latency_ms + " ms" : (it.error || "不可达");
      }
    });
  }

  function markFriendsChecking() {
    $$(".friend-card").forEach(card => {
      card.classList.add("checking");
      const state = card.querySelector("[data-fl-state]");
      if (state) state.textContent = "检测中…";
    });
  }

  async function loadFriendHealth() {
    if (!$$(".friend-card").length) return;
    markFriendsChecking();
    try {
      const report = await fetchFriendsHealth();
      paintFriendHealth(report);
    } catch {
      paintFriendHealth(null);
    }
  }

  let healthTimer: number | null = null;
  function startFriendHealthPolling() {
    if (healthTimer) return;
    // 后端每 5 分钟探测一次，前端同频拉取；切回标签页且数据过期时立即刷新
    healthTimer = window.setInterval(() => { void loadFriendHealth(); }, 300_000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && Date.now() - healthFetchedAt > 240_000) {
        void loadFriendHealth();
      }
    });
  }

  function renderData() {
    const hp = $("#homePosts");
    if (hp) hp.innerHTML = DATA.posts.slice(0, 3).map(p => postRow(p, false, true)).join("");

    renderPostList("blog");
    renderPostList("diary");
    void refreshLivePosts();

    renderGuestbook(DATA.messages);

    const fg = $("#friendGrid");
    if (fg) fg.innerHTML = DATA.friends.map(friendCard).join("");

    $$("[data-post-count]").forEach(el => el.textContent = `${DATA.posts.filter(p => p.kind !== "diary").length} ENTRIES`);
    $$("[data-diary-count]").forEach(el => el.textContent = `${DATA.posts.filter(p => p.kind === "diary").length} ENTRIES`);
    $$("[data-friend-count]").forEach(el => el.textContent = DATA.friends.length);
    $$("[data-message-count]").forEach(el => el.textContent = DATA.messages.length);
  }

  /* ---------- live content refresh (guestbook / friends / applications) ---------- */
  let liveMessages: SiteMessage[] = [];
  async function loadLiveSite() {
    try {
      const [msgs, friends] = await Promise.all([fetchMessages(), fetchFriends()]);
      liveMessages = msgs;
      renderGuestbook(msgs.filter(m => m.status === "approved"));
      renderMessageBars(msgs);
      $$("[data-message-count]").forEach(el => el.textContent = String(msgs.filter(m => m.status === "approved").length));
      if (friends.friends.length) {
        const fg = $("#friendGrid");
        if (fg) fg.innerHTML = friends.friends.map(friendCard).join("");
        $$("[data-friend-count]").forEach(el => el.textContent = String(friends.friends.length));
      }
      renderApplications(friends.recent || []);
      void loadFriendHealth();
      startFriendHealthPolling();
    } catch {
      /* API offline: keep the bundled fallback */
    }
  }
  renderData();
  bindPagers();
  sanitizeText();
  void loadLiveSite();
  void loadSongs();
  decorateTechChips();
  $$(".social .sg").forEach(el => el.setAttribute("aria-hidden", "true"));
  void loadSiteConfig().then(cfg => applySiteConfig(cfg));

  /* 旧版本把 `{user:{role}}` 扁平化错了，缓存里可能留着 role="user"；
     启动时用 /auth/me 校一次，顺便同步名字与验证状态。 */
  void (async () => {
    const cached = getAuth();
    if (!cached?.token) return;
    const me = await apiMe(cached.token);
    if (!me) {
      setAuth(null);
      renderAuth();
      return;
    }
    const role = me.role === "owner" ? "owner" : "user";
    if (cached.role !== role || cached.name !== me.name || cached.email !== me.email) {
      setAuth({ ...cached, email: me.email, role, name: me.name ?? cached.name });
      renderAuth();
    }
  })();

  /* 标题在任何路由/配置重写之后都收口成统一格式 */
  const titleEl = document.querySelector("title");
  if (titleEl) {
    new MutationObserver(() => syncDocTitle()).observe(titleEl, { childList: true, characterData: true, subtree: true });
  }
  window.addEventListener("hashchange", () => setTimeout(syncDocTitle, 0));
  syncDocTitle();

  function initSponsor() {
    const img = document.getElementById("sponsorQr") as HTMLImageElement | null;
    const empty = document.getElementById("sponsorEmpty");
    if (!img) return;
    img.addEventListener("error", () => {
      img.hidden = true;
      if (empty) empty.hidden = false;
    });
    img.addEventListener("load", () => {
      img.hidden = false;
      if (empty) empty.hidden = true;
    });
  }
  initSponsor();

  /* ---------- collections ---------- */
  let galleryApiRef = null;
  galleryApiRef = initGallery({ $, $$, toast, openModal, closeModals, getAuth });

  /* ---------- article reader ---------- */
  let articleToken = 0;

  const CODE_KW = {
    bash: ["if", "then", "else", "elif", "fi", "for", "do", "done", "while", "case", "esac", "function", "echo", "export", "local", "return", "sudo", "cd", "git", "curl", "wget", "grep", "awk", "sed", "cat", "chmod", "chown", "npm", "pnpm", "python", "pip", "node", "go", "cargo", "docker", "ssh", "scp", "tar", "unzip", "make"],
    powershell: ["param", "function", "if", "else", "elseif", "foreach", "for", "while", "return", "try", "catch", "finally", "throw", "Get-", "Set-", "New-", "Write-", "Start-", "Stop-"],
    python: ["def", "class", "import", "from", "return", "if", "else", "elif", "for", "while", "try", "except", "finally", "with", "as", "lambda", "yield", "raise", "True", "False", "None", "and", "or", "not", "in", "is"],
    go: ["func", "package", "import", "return", "if", "else", "for", "range", "var", "const", "type", "struct", "interface", "map", "chan", "nil", "true", "false", "go", "defer", "select", "switch", "case"],
    javascript: ["const", "let", "var", "function", "return", "if", "else", "for", "while", "import", "export", "class", "new", "await", "async", "try", "catch", "true", "false", "null", "undefined", "this", "typeof"],
    json: ["true", "false", "null"],
    sql: ["select", "from", "where", "insert", "update", "delete", "join", "left", "right", "on", "group", "order", "by", "limit", "and", "or", "not", "null", "as", "values", "into", "create", "table", "index"],
    auto: ["if", "then", "else", "elif", "fi", "for", "while", "do", "done", "function", "return", "def", "class", "import", "from", "try", "except", "with", "as", "lambda", "yield", "raise", "const", "let", "var", "new", "await", "async", "package", "func", "range", "struct", "interface", "nil", "true", "false", "null", "None", "True", "False", "select", "from", "where", "insert", "update", "delete", "join", "group", "order", "by", "limit", "and", "or", "not", "echo", "export", "sudo", "git", "cd", "python", "pip", "npm", "pnpm", "docker", "Get-", "Set-", "New-", "Write-", "Start-", "param"],
  };

  function paintCodeLine(line, lang) {
    const kws = CODE_KW[lang] || CODE_KW.auto;
    if (!kws) return escRaw(line) || " ";
    const parts = [];
    const re = /("(""|[^"])*"|'([^'])*'|#[^\n]*|\/\/[^\n]*|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][\w-]*\b)/g;
    let last = 0;
    let m;
    while ((m = re.exec(line))) {
      if (m.index > last) parts.push(escRaw(line.slice(last, m.index)));
      const tk = m[0];
      let cls = "";
      if (/^["']/.test(tk)) cls = "tok-str";
      else if (/^(#|\/\/)/.test(tk)) cls = "tok-com";
      else if (/^\d/.test(tk)) cls = "tok-num";
      else if (kws.indexOf(tk) >= 0 || kws.some(k => k.endsWith("-") && tk.indexOf(k) === 0)) cls = "tok-kw";
      parts.push(cls ? `<span class="${cls}">${escRaw(tk)}</span>` : escRaw(tk));
      last = m.index + tk.length;
    }
    if (last < line.length) parts.push(escRaw(line.slice(last)));
    return parts.join("") || " ";
  }

  /* ---------- article TOC (left column) ---------- */
  type TocEntry = { id: string; el: HTMLElement; btn: HTMLButtonElement };
  let tocEntries: TocEntry[] = [];
  const tocLayout = articleView.querySelector("[data-reader-layout]") as HTMLElement | null;
  const tocAside = articleView.querySelector("[data-reader-toc]") as HTMLElement | null;
  const tocNav = articleView.querySelector("[data-toc-nav]") as HTMLElement | null;
  const tocToggle = articleView.querySelector("[data-toc-toggle]") as HTMLButtonElement | null;

  function buildToc() {
    if (!tocNav || !tocAside || !tocLayout) return;
    tocEntries = [];
    tocNav.innerHTML = "";
    const body = articleView.querySelector("[data-reader-body]") as HTMLElement | null;
    const titleEl = articleView.querySelector("[data-reader-title]") as HTMLElement | null;
    const items: { el: HTMLElement; level: number; text: string }[] = [];
    if (titleEl) items.push({ el: titleEl, level: 1, text: titleEl.textContent || "文章" });
    body?.querySelectorAll("h1,h2,h3,h4").forEach((h) => {
      const lvl = Number(h.tagName.slice(1));
      items.push({ el: h as HTMLElement, level: lvl, text: (h.textContent || "").trim() });
    });
    if (items.length < 2) {
      tocAside.hidden = true;
      tocLayout.classList.add("no-toc");
      return;
    }
    items.forEach((it, i) => {
      const id = it.level === 1 ? "toc-top" : `toc-h-${i}`;
      it.el.id = id;
      it.el.style.scrollMarginTop = "96px";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `toc-link toc-l${Math.min(it.level, 4)}`;
      btn.textContent = it.text;
      btn.dataset.tocTarget = id;
      btn.title = it.text;
      btn.addEventListener("click", () => {
        const rect = it.el.getBoundingClientRect();
        const top = window.scrollY + rect.top - (it.level === 1 ? 110 : 92);
        window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
        setTocActive(id);
      });
      tocNav.appendChild(btn);
      tocEntries.push({ id, el: it.el, btn });
    });
    tocAside.hidden = false;
    tocLayout.classList.remove("no-toc");
    if (localStorage.getItem("v2_toc_collapsed") === "1") setTocCollapsed(true);
    setTocActive(tocEntries[0]?.id || "");
  }

  function setTocActive(id: string) {
    tocEntries.forEach((e) => e.btn.classList.toggle("is-active", e.id === id));
  }

  function setTocCollapsed(collapsed: boolean) {
    tocAside?.classList.toggle("is-collapsed", collapsed);
    if (tocToggle) {
      tocToggle.textContent = collapsed ? "展开 ▾" : "收起 ▴";
      tocToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
    }
    try { localStorage.setItem("v2_toc_collapsed", collapsed ? "1" : "0"); } catch { /* ignore */ }
  }

  tocToggle?.addEventListener("click", () => {
    setTocCollapsed(!tocAside?.classList.contains("is-collapsed"));
  });

  function updateTocSpy() {
    if (!tocEntries.length || !articleView?.classList.contains("is-active")) return;
    const threshold = 150;
    let current = tocEntries[0].id;
    for (const e of tocEntries) {
      if (e.el.getBoundingClientRect().top <= threshold) current = e.id;
      else break;
    }
    setTocActive(current);
  }

  /* ---------- MC world-loading screen (chunk colormap + progress bar) ---------- */
  const MC_STATES = [
    "empty", "structure_starts", "structure_references", "biomes", "noise", "surface",
    "carvers", "features", "initialize_light", "light", "spawn", "full",
  ];
  const MC_COLORS = [
    "#000000", "#545454", "#999999", "#5F6191", "#80B252", "#D1D1D1", "#726809",
    "#303572", "#21C600", "#CCCCCC", "#FFE0A0", "#F26060", "#FFFFFF",
  ];
  const MC_FINAL = ["#21C600", "#80B252", "#726809", "#D1D1D1", "#FFE0A0", "#FFFFFF", "#303572"];

  function mcSeeded(seed: string) {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
    return () => {
      h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
      return ((h >>> 0) % 100000) / 100000;
    };
  }

  function mcLoaderHtml(slug: string) {
    return `<div class="mc-load" data-mc-load data-seed="${esc(slug)}" role="status" aria-live="polite">
      <canvas class="mc-map" width="24" height="24" aria-hidden="true"></canvas>
      <div class="mc-load-msg">加载地形中…</div>
      <div class="mc-bar"><span data-mc-bar></span></div>
      <div class="mc-load-meta"><span data-mc-meta>CHUNK 00 / 12</span><span data-mc-pct>0%</span></div>
    </div>`;
  }

  function startMcLoading(slug: string) {
    const body = articleView.querySelector("[data-reader-body]") as HTMLElement;
    body.innerHTML = mcLoaderHtml(slug);
    const host = body.querySelector("[data-mc-load]") as HTMLElement;
    const canvas = host.querySelector("canvas") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d");
    const bar = host.querySelector("[data-mc-bar]") as HTMLElement;
    const pctEl = host.querySelector("[data-mc-pct]") as HTMLElement;
    const metaEl = host.querySelector("[data-mc-meta]") as HTMLElement;
    const N = 24;
    const rnd = mcSeeded(slug || "dazidian");
    const cells: { d: number; final: string; start: number; span: number }[] = [];
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const dx = (x + 0.5) / N - 0.5, dy = (y + 0.5) / N - 0.5;
        const dist = Math.hypot(dx, dy) / 0.707;
        cells.push({
          d: dist + rnd() * 0.18,
          final: MC_FINAL[Math.floor(rnd() * MC_FINAL.length)],
          start: dist * 0.5 + rnd() * 0.08,
          span: 0.32 + rnd() * 0.14,
        });
      }
    }
    let target = 0.16, progress = 0.04, raf = 0, disposed = false;
    const t0 = performance.now();
    const draw = () => {
      if (disposed) return;
      if (target < 0.92) target = Math.min(0.92, target + 0.0009);
      progress += (target - progress) * 0.07;
      if (target >= 1) progress += (1 - progress) * 0.22;
      if (progress > 0.998) progress = 1;
      bar.style.transform = `scaleX(${Math.max(0.02, progress).toFixed(4)})`;
      pctEl.textContent = `${Math.round(progress * 100)}%`;
      const stage = Math.min(11, Math.floor(progress * 12));
      metaEl.textContent = `CHUNK ${String(stage + 1).padStart(2, "0")} / 12 · ${MC_STATES[stage]}`;
      if (ctx) {
        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, N, N);
        for (let i = 0; i < cells.length; i++) {
          const c = cells[i];
          const local = (progress - c.start) / c.span;
          let color = "#000000";
          if (local >= 1) color = c.final;
          else if (local > 0) color = MC_COLORS[Math.min(MC_COLORS.length - 1, Math.floor(local * (MC_COLORS.length - 1)))];
          ctx.fillStyle = color;
          ctx.fillRect(i % N, Math.floor(i / N), 1, 1);
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    return {
      setTarget(p: number) { target = Math.max(target, Math.min(1, p)); },
      async finish() {
        target = 1;
        const minVisible = 720;
        await new Promise<void>((resolve) => {
          const check = () => {
            if (disposed) return resolve();
            if (progress >= 0.995 && performance.now() - t0 >= minVisible) resolve();
            else requestAnimationFrame(check);
          };
          check();
        });
        host.classList.add("is-done");
        await new Promise((r) => setTimeout(r, 240));
        disposed = true;
        cancelAnimationFrame(raf);
      },
      cancel() { disposed = true; cancelAnimationFrame(raf); },
    };
  }

  async function showArticle(slug) {
    const token = ++articleToken;
    let post = DATA.posts.find(p => p.slug === slug) || DATA.posts.find(p => String(p.id) === slug);
    if (!post) {
      try {
        const res = await fetch(`/api/go/posts/${encodeURIComponent(slug)}`, { headers: { accept: "application/json" } });
        if (res.ok) {
          const payload = await res.json();
          const raw = payload?.post;
          if (raw?.slug) {
            post = {
              id: raw.slug,
              slug: raw.slug,
              title: String(raw.title || raw.slug),
              excerpt: String(raw.excerpt || ""),
              date: String(raw.date || ""),
              kind: String(raw.kind || "blog"),
              tags: Array.isArray(raw.tags) ? raw.tags : [],
              read: Number(raw.read || 1),
            } as any;
          }
        }
      } catch { /* fall through to the blog list */ }
    }
    if (!post) { setView("blog"); return; }
    const v = articleView;
    v.querySelector("[data-reader-date]").textContent = post.date;
    v.querySelector("[data-reader-kind]").textContent = post.kind === "diary" ? "DIARY / 日志" : "BLOG / 博客";
    v.querySelector("[data-reader-read]").textContent = `${readMin(post)} MIN READ`;
    v.querySelector("[data-reader-title]").textContent = post.title;
    v.querySelector("[data-reader-excerpt]").textContent = post.excerpt;
    window.scrollTo(0, 0);
    v.querySelector("[data-reader-tags]").innerHTML = (post.tags || []).map(t => `<i>${esc(String(t).toUpperCase())}</i>`).join("");
    const readerLike = v.querySelector("[data-reader-like]");
    void ensurePostLikes().then(() => paintPostLike(readerLike, post.slug));
    if (readerLike) readerLike.onclick = async () => {
      if (!readAuth()) { toast("登录后才能收藏"); openModal("account"); return; }
      try {
        const out = await toggleLike("post", post.slug);
        if (!postLikeState) postLikeState = { counts: {}, mine: new Set() };
        postLikeState.counts[post.slug] = out.count;
        if (out.liked) postLikeState.mine.add(post.slug); else postLikeState.mine.delete(post.slug);
        paintPostLike(readerLike, post.slug);
        toast(out.liked ? "已加入我的收藏" : "已取消收藏");
      } catch (error: any) { toast(error.message || "操作失败"); }
    };
    const body = v.querySelector("[data-reader-body]");
    tocEntries = [];
    if (tocNav) tocNav.innerHTML = "";
    if (tocAside) tocAside.hidden = true;
    tocLayout?.classList.add("no-toc");
    const loader = startMcLoading(post.slug);
    document.title = `${post.title} — DaZiDian's Blog`;
    setView("article", false);
    try {
      let markdown = "";
      try {
        loader.setTarget(0.45);
        const res = await fetch(`/api/go/posts/${encodeURIComponent(post.slug)}`, { headers: { accept: "application/json" } });
        if (res.ok) {
          const payload = await res.json();
          markdown = String(payload?.post?.content || "");
        }
        loader.setTarget(0.78);
      } catch { /* fall back to the bundled markdown */ }
      if (!markdown) {
        const mod = await import("./articles");
        markdown = mod.ARTICLES[post.slug] || "";
      }
      loader.setTarget(0.9);
      const html = marked.parse(markdown, { async: false });
      await loader.finish();
      if (token !== articleToken) return;
      body.innerHTML = html;
      body.querySelectorAll("pre > code").forEach(code => {
        const raw = (code.textContent || "").replace(/\n$/, "");
        const lines = raw.split("\n");
        const lang = (String(code.className).match(/language-([\w-]+)/) || [])[1] || "";
        code.innerHTML = lines.map(line => `<span class="code-line">${paintCodeLine(line, lang)}</span>`).join("");
        code.parentElement?.classList.add("has-lines");
      });
      body.querySelectorAll("img").forEach(img => { img.loading = "lazy"; img.decoding = "async"; img.referrerPolicy = "no-referrer"; });
      body.querySelectorAll("a[href^='http']").forEach(a => { a.target = "_blank"; a.rel = "noopener noreferrer"; });
      body.querySelectorAll("script").forEach(el => el.remove());
      wrapSymbols(body);
      buildToc();
      window.scrollTo(0, 0);
    } catch (err) {
      loader.cancel();
      if (token === articleToken) body.innerHTML = `<p class="reader-loading">正文加载失败，请稍后再试。</p>`;
    }
  }
  route();

  /* ---------- scroll reveal ---------- */
  const revealSel = ".product-card,.post-row,.friend-card,.collection-card,.device-row,.shop-card,.rule-card,.stat-card,.friend-apply,.member-card,.about-card";
  function updateReveal() {
    const active = document.querySelector(".view.is-active");
    if (!active) return;
    active.querySelectorAll(".reveal").forEach(el => {
      const r = el.getBoundingClientRect();
      const visible = r.top < innerHeight * 0.96 && r.bottom > 54;
      el.classList.toggle("in", visible);
    });
  }
  function setupReveal() {
    const active = document.querySelector(".view.is-active");
    if (!active) return;
    active.querySelectorAll(revealSel).forEach((el, i) => {
      if (!el.classList.contains("reveal")) {
        el.classList.add("reveal");
        el.style.transitionDelay = `${Math.min(i, 6) * 24}ms`;
      }
    });
    updateReveal();
  }
  let revealQueued = false;
  window.addEventListener("scroll", () => {
    if (revealQueued) return;
    revealQueued = true;
    requestAnimationFrame(() => { updateReveal(); updateTocSpy(); revealQueued = false; });
  }, { passive: true });
  setupReveal();

  /* ---------- block break particles ---------- */
  const breakColors = ["#8bdc6a", "#5f9f4a", "#c6e8a2", "#426e33", "#d7c08b"];
  function blockBurst(x, y) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const host = document.createElement("div");
    host.className = "block-burst";
    host.style.left = `${x}px`;
    host.style.top = `${y}px`;
    for (let i = 0; i < 7; i++) {
      const p = document.createElement("span");
      p.style.setProperty("--dx", `${(Math.random() * 54 - 27).toFixed(1)}px`);
      p.style.setProperty("--dy", `${(Math.random() * 46 - 28).toFixed(1)}px`);
      p.style.setProperty("--c", breakColors[i % breakColors.length]);
      p.style.animationDelay = `${Math.random() * 16}ms`;
      host.appendChild(p);
    }
    document.body.appendChild(host);
    setTimeout(() => host.remove(), 720);
  }
  document.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    if (!e.target.closest("a,button,.slot,.product-card,.friend-card,.post-row,.collection-card,.shop-card")) return;
    blockBurst(e.clientX, e.clientY);
  });

  /* ---------- boot loader ---------- */
  const boot = $("#loader");
  const bootParams = new URLSearchParams(location.search);
  let bootDone = false, bootSkipped = false;
  function finishBoot() {
    if (bootDone || !boot) return;
    bootDone = true;
    const fill = $("#progressFill"), pct = $("#loadPct");
    if (fill) fill.style.width = "100%";
    if (pct) pct.textContent = "100%";
    setTimeout(() => {
      boot.classList.add("hide");
      document.body.classList.remove("boot");
      setTimeout(() => boot.remove(), 500);
    }, 180);
  }
  const BOOT_SEEN_KEY = "v2_boot_seen";
  function startBoot() {
    if (!boot) return;
    if (bootParams.get("noboot") === "1" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      boot.remove(); return;
    }
    document.body.classList.add("boot");
    const fill = $("#progressFill"), num = $("#loadPct");
    const show = (v: number) => {
      if (fill) fill.style.width = `${v}%`;
      if (num) num.textContent = `${v}%`;
    };
    if (bootParams.get("bootfreeze") === "1") { show(68); return; }
    show(2);

    /* 首次访问完整播完传送门；之后视频走浏览器缓存，只为动画留一个短过场，
       让首屏尽快可用（加载速度优先） */
    const bootStart = performance.now();
    let bootSeen = false;
    try { bootSeen = localStorage.getItem(BOOT_SEEN_KEY) === "1"; } catch {}
    const MIN_BOOT_MS = bootSeen ? 450 : 1500;
    const MAX_BOOT_MS = bootSeen ? 1800 : 15000;
    let finished = false;
    let last = 2;
    const tick = (v: number) => { last = Math.max(last, Math.min(99, Math.round(v))); show(last); };
    const finish = () => {
      if (finished || bootDone) return;
      finished = true;
      try { localStorage.setItem(BOOT_SEEN_KEY, "1"); } catch {}
      const rest = Math.max(0, MIN_BOOT_MS - (performance.now() - bootStart));
      setTimeout(finishBoot, rest);
    };

    const video = $("#bootVideo");
    if (video) {
      video.loop = false;
      video.muted = true;
      try { video.currentTime = 0; } catch {}
      const kickPlay = () => { const p = video.play(); if (p && p.catch) p.catch(() => {}); };
      kickPlay();
      video.addEventListener("canplay", kickPlay);
      video.addEventListener("playing", kickPlay);
      document.addEventListener("pointerdown", kickPlay, { once: true });
      video.addEventListener("ended", finish, { once: true });
      const timer = setInterval(() => {
        if (finished) return;
        const dur = video.duration;
        if (Number.isFinite(dur) && dur > 0) tick((video.currentTime / dur) * 100);
        else tick(last + 0.6);
      }, 100);
      setTimeout(() => clearInterval(timer), MAX_BOOT_MS);
    } else {
      const timer = setInterval(() => { if (finished) return; tick(last + 3); }, 120);
      setTimeout(() => clearInterval(timer), MAX_BOOT_MS);
    }

    setTimeout(finish, MAX_BOOT_MS);
    const skip = $("[data-skip]");
    if (skip) skip.addEventListener("click", () => { bootSkipped = true; finishBoot(); });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !bootDone) { bootSkipped = true; finishBoot(); }
    });
  }
  if (new URLSearchParams(location.search).get("account") === "1") {
  setTimeout(() => document.querySelector('[data-modal="account"]')?.click(), 500);
}
startBoot();

  /* ---------- portal (entry / preview) + gif (internal navigation) ---------- */
  const portal = $("#portal");
  let portalBusy = false;
  function showEntryPortal(duration = 460) {
    if (!portal || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (portalBusy) return;
    portalBusy = true;
    const l = portal.querySelector(".portal-label");
    const t = portal.querySelector(".portal-title");
    const s = portal.querySelector(".portal-sub");
    if (l) l.textContent = "NETHER PORTAL / 入站";
    if (t) t.textContent = "进入：DAZIDIAN";
    if (s) s.textContent = "世界已生成 / 正在进入";
    const video = portal.querySelector("video");
    if (video) { try { video.muted = true; video.currentTime = 0; const p = video.play(); if (p && p.catch) p.catch(() => {}); } catch {} }
    portal.classList.add("on");
    setTimeout(() => { portal.classList.remove("on"); portalBusy = false; }, duration);
  }
  function showExitPortal(label, duration = 700) {
    if (!portal || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (portalBusy) return;
    portalBusy = true;
    const l = portal.querySelector(".portal-label");
    const t = portal.querySelector(".portal-title");
    const s = portal.querySelector(".portal-sub");
    if (l) l.textContent = "NETHER PORTAL / 出站";
    if (t) t.textContent = `离开：${label || "站外"}`;
    if (s) s.textContent = "正在离开本站 / 0.7 秒";
    const video = portal.querySelector("video");
    if (video) { try { video.muted = true; video.currentTime = 0; const p = video.play(); if (p && p.catch) p.catch(() => {}); } catch {} }
    portal.classList.add("on");
    setTimeout(() => { portal.classList.remove("on"); portalBusy = false; }, duration);
  }

  const gifScene = $("#gifScene");
  const gifImg = $("#gifSceneImg");
  const gifTitle = $("#gifTitle");
  const gifSub = $("#gifSub");
  const GIFS = [
    { src: "assets/gifs/steve-pig.gif", label: "STEVE / CARROT & PIG" },
    { src: "assets/gifs/alex-wolf.gif", label: "ALEX / BONE & WOLF" },
    { src: "assets/gifs/cat-creeper.gif", label: "CAT / CREEPER CHASE" },
    { src: "assets/gifs/golem-zombie.gif", label: "IRON GOLEM / ZOMBIE" }
  ];
  let gifBusy = false;
  function gifTo(href, label) {
    if (!gifScene || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      location.hash = href;
      return;
    }
    if (gifBusy) return;
    gifBusy = true;
    let entered = false, revealed = false;
    const pick = GIFS[Math.floor(Math.random() * GIFS.length)];
    const enter = () => {
      if (entered) return;
      entered = true;
      location.hash = href;
    };
    const reveal = () => {
      if (revealed) return;
      revealed = true;
      gifScene.classList.add("on");
      setTimeout(() => gifScene.classList.add("ready"), 120);
      setTimeout(enter, 260);
    };
    if (gifImg) {
      gifImg.onload = reveal;
      gifImg.src = pick.src;
    }
    if (gifTitle) gifTitle.textContent = `前往：${label || "下一页"}`;
    if (gifSub) gifSub.textContent = `${pick.label}`;
    setTimeout(reveal, 500);
    setTimeout(() => {
      gifScene.classList.remove("on", "ready");
      if (gifImg) gifImg.onload = null;
      gifBusy = false;
    }, 1100);
  }
  function showGifPreview() {
    if (!gifScene) return;
    const pick = GIFS[0];
    if (gifImg) gifImg.src = pick.src;
    if (gifTitle) gifTitle.textContent = "前往：日志";
    if (gifSub) gifSub.textContent = `${pick.label}`;
    gifScene.classList.add("on");
    setTimeout(() => gifScene.classList.add("ready"), 180);
  }
  document.addEventListener("click", e => {
    const a = e.target.closest('a[href^="#/"]');
    if (!a || a.dataset.noPortal === "1") return;
    const href = a.getAttribute("href");
    if (!href || href === location.hash) return;
    e.preventDefault();
    const label = a.dataset.label || (a.querySelector("b") ? a.querySelector("b").textContent : a.textContent).trim();
    gifTo(href, label);
  });
  document.addEventListener("click", e => {
    const a = e.target.closest('a[href^="http"]');
    if (!a || a.dataset.noPortal === "1") return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    let url;
    try { url = new URL(a.href); } catch { return; }
    if (url.origin === location.origin) return;
    e.preventDefault();
    const named = a.querySelector("b,strong") || [...a.querySelectorAll("span")].pop();
    const label = a.dataset.label || a.getAttribute("aria-label") || (named && named.textContent.trim()) || (a.textContent || "").trim().slice(0, 18) || "站外";
    showExitPortal(label, 900);
    const target = a.target || "_blank";
    setTimeout(() => {
      const w = window.open(a.href, target);
      if (w) w.opener = null; else location.href = a.href;
    }, 700);
  });

  /* ---------- sidebar ---------- */
  const sideBtn = $('[data-action="side"]');
  function toggleSide() {
    const open = !document.body.classList.contains("side-open");
    document.body.classList.toggle("side-open", open);
    if (sideBtn) {
      sideBtn.setAttribute("aria-expanded", String(open));
      sideBtn.setAttribute("aria-label", open ? "收起侧栏" : "展开侧栏");
    }
  }


  /* ---------- chest toggle: fully collapsed sidebar ---------- */
  const chestBtn = $("#chestToggle") as HTMLButtonElement | null;
  let chestBusy = false;
  function setChestOpen(open: boolean) {
    if (!chestBtn) return;
    chestBtn.classList.toggle("open", open);
    chestBtn.setAttribute("aria-expanded", String(open));
  }
  function setSideCollapsed(collapsed: boolean) {
    document.body.classList.toggle("side-collapsed", collapsed);
    if (!collapsed) document.body.classList.add("side-open");
    ["#sidebar", "#player"].forEach(sel => {
      const rail = $(sel);
      if (!rail) return;
      rail.setAttribute("aria-hidden", String(collapsed));
      try { (rail as HTMLElement).inert = collapsed; } catch {}
    });
    if (sideBtn) {
      sideBtn.setAttribute("aria-expanded", String(!collapsed));
      sideBtn.setAttribute("aria-label", collapsed ? "展开侧栏" : "收起侧栏");
    }
    if (chestBtn) chestBtn.setAttribute("aria-label", collapsed ? "展开侧栏" : "收起侧栏");
  }
  if (chestBtn) {
    chestBtn.addEventListener("click", () => {
      if (chestBusy) return;
      chestBusy = true;
      const collapsed = document.body.classList.contains("side-collapsed");
      setChestOpen(true);
      window.setTimeout(() => {
        setSideCollapsed(!collapsed);
        window.setTimeout(() => {
          setChestOpen(false);
          chestBusy = false;
        }, 280);
      }, 210);
    });
  }
  /* ---------- theme / palette / language ---------- */
  const paletteList = [
    { id: "moss", label: "苔藓绿 / MOSS" },
    { id: "redstone", label: "红石红 / REDSTONE" },
    { id: "amethyst", label: "紫水晶 / AMETHYST" }
  ];
  let toastTimer;
  function toast(text) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
  }

  function applyTheme(theme) {
    root.dataset.theme = theme;
    const icon = theme === "dark" ? "#i-moon" : "#i-sun";
    ["#themeIcon use", '[data-bind="sideTheme"] use'].forEach(sel => {
      const node = $(sel);
      if (node) node.setAttribute("href", icon);
    });
    store.set("dz-theme", theme);
    updateClocks();
  }
  const previewTheme = new URLSearchParams(location.search).get("theme");
  applyTheme(["light", "dark"].includes(previewTheme) ? previewTheme : store.get("dz-theme", "dark"));

  function updateClocks() {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hour12: false
    }).formatToParts(new Date());
    const get = t => Number((parts.find(p => p.type === t) || {}).value || 0);
    const h = get("hour"), m = get("minute");
    const time = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    const frame = Math.round((((h + m / 60) - 12 + 24) % 24) * 64 / 24) % 64;
    const col = frame % 8, row = Math.floor(frame / 8);
    $$("[data-clock]").forEach(el => {
      el.style.backgroundPosition = `${-col * 32}px ${-row * 32}px`;
      el.title = `Minecraft 时钟 / 北京时间 ${time}`;
    });
    $$('[data-action="theme"]').forEach(el => el.title = `昼夜模式 / 北京时间 ${time}`);
  }
  updateClocks();
  setInterval(updateClocks, 30000);

  function toggleTheme() {
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    toast(next === "dark" ? "已切换到夜间模式" : "已切换到日间模式");
  }

  function cyclePalette() {
    const cur = root.dataset.palette || "moss";
    const i = paletteList.findIndex(p => p.id === cur);
    const next = paletteList[(i + 1) % paletteList.length];
    root.dataset.palette = next.id;
    store.set("dz-palette", next.id);
    toast(`配色：${next.label}`);
  }
  const savedPalette = store.get("dz-palette", "moss");
  if (paletteList.some(p => p.id === savedPalette)) root.dataset.palette = savedPalette;

  function toggleLang() {
    const next = root.dataset.lang === "en" ? "zh" : "en";
    root.dataset.lang = next;
    document.documentElement.lang = next === "en" ? "en" : "zh-CN";
    $$("[data-zh]").forEach(el => {
      el.textContent = el.dataset[next] || el.dataset.zh;
    });
    $$("[data-lang-btn]").forEach(btn => {
      btn.textContent = next === "en" ? "中" : "EN";
      btn.dataset.lang = next;
      btn.setAttribute("aria-label", next === "en" ? "切换到中文" : "Switch to English");
    });
    toast(next === "en" ? "Language: English (nav)" : "语言：中文");
  }

  /* ---------- mobile menu ---------- */
  function closeMenu() {
    if (!panel) return;
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
    document.body.classList.remove("menu-open");
    if (menuBtn) menuBtn.setAttribute("aria-expanded", "false");
  }
  function toggleMenu() {
    if (!panel) return;
    const open = !panel.classList.contains("open");
    panel.classList.toggle("open", open);
    panel.setAttribute("aria-hidden", String(!open));
    document.body.classList.toggle("menu-open", open);
    if (menuBtn) menuBtn.setAttribute("aria-expanded", String(open));
  }

  /* ---------- music box: real <audio> playback ---------- */
  const audio = new Audio();
  audio.preload = "metadata";
  audio.volume = 0.85;
  let tracks = [];
  let trackIndex = 0;
  let loop = false;
  let lyrics = [];
  let lyricIndex = -1;

  const fmt = s => `${Math.floor((Number.isFinite(s) ? s : 0) / 60)}:${String(Math.floor((Number.isFinite(s) ? s : 0) % 60)).padStart(2, "0")}`;
  const isPlaying = () => !audio.paused && !audio.ended && audio.readyState > 0;

  function parseLrc(text) {
    if (!text) return [];
    const out = [];
    const timeRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]|\[(\d{2})(\d{2})(?:\.(\d{1,3}))?\]/g;
    String(text).split(/\r?\n/).forEach(raw => {
      const tags = raw.match(/^\s*(?:(?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])|(?:\[\d{2}\d{2}(?:\.\d{1,3})?\]))+/);
      if (!tags) return;
      const times = [];
      let tm;
      timeRe.lastIndex = 0;
      while ((tm = timeRe.exec(tags[0]))) {
        if (tm[1] !== undefined) {
          const frac = tm[3] ? Number(`0.${tm[3].padEnd(3, "0")}`) : 0;
          times.push(Number(tm[1]) * 60 + Number(tm[2]) + frac);
        } else {
          const frac = tm[6] ? Number(`0.${tm[6].padEnd(3, "0")}`) : 0;
          times.push(Number(tm[4]) * 60 + Number(tm[5]) + frac);
        }
      }
      if (!times.length) return;
      const body = raw.slice(tags[0].length);
      const words = [];
      if (/<\d{1,2}:\d{2}/.test(body)) {
        let cur = times[0];
        body.split(/(<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>)/).forEach(chunk => {
          if (!chunk) return;
          const wm = chunk.match(/^<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>$/);
          if (wm) {
            const f = wm[3] ? Number(`0.${wm[3].padEnd(3, "0")}`) : 0;
            cur = Number(wm[1]) * 60 + Number(wm[2]) + f;
          } else if (chunk.trim()) {
            words.push({ t: cur, text: chunk });
          }
        });
      }
      const plain = words.length ? words.map(w => w.text).join("") : body.trim();
      if (!plain) return;
      times.forEach(t => out.push({ t, text: plain, words: words.length ? words : null }));

    });
    return out.sort((a, b) => a.t - b.t);
  }

  function renderLyrics() {
    const box = document.querySelector('[data-bind="lyrics"]');
    const lines = box && box.querySelector(".lyric-lines");
    if (!lines) return;
    if (!lyrics.length) {
      lines.innerHTML = '<p class="lyric-empty">这首曲子还没有歌词。</p>';
      return;
    }
    lines.innerHTML = lyrics.map((l, i) => {
      const body = l.words
        ? l.words.map((w, k) => `<span class="lw" data-k="${k}" data-w="${w.t}">${escRaw(w.text)}</span>`).join("")
        : escRaw(l.text);
      return `<p data-lyric="${i}" data-t="${l.t}">${body}</p>`;
    }).join("");
    wrapSymbols(lines);
    lyricIndex = -1;
    lines.scrollTop = 0;
  }

  const DESK_KEY = "v2_desk_lyrics";
  let deskOn = false;
  let deskBox: HTMLElement | null = null;

  function ensureDeskBox() {
    if (deskBox) return deskBox;
    const box = document.createElement("div");
    box.id = "deskLyrics";
    box.className = "desk-lyrics";
    box.innerHTML = [
      '<button class="dl-x" data-action="desk-close" aria-label="关闭桌面歌词"><svg class="icon"><use href="#i-close" /></svg></button>',
      '<p class="dl-cur">未在播放</p>',
      '<p class="dl-next"></p>',
    ].join("");
    document.body.appendChild(box);
    // drag
    let sx = 0, sy = 0, ox = 0, oy = 0, dragging = false, zoom = 1;
    box.addEventListener("pointerdown", e => {
      const t = e.target as HTMLElement;
      if (t.closest("[data-action='desk-close']")) return;
      dragging = true;
      const r = box.getBoundingClientRect();
      // 页面在桌面端有 zoom:1.2；getBoundingClientRect 返回视觉像素，
      // 而 style.left/top 使用布局像素，必须按缩放比换算，否则拖动会“虚位”。
      zoom = box.offsetWidth ? r.width / box.offsetWidth : 1;
      sx = e.clientX; sy = e.clientY;
      ox = r.left / zoom; oy = r.top / zoom;
      box.style.left = r.left / zoom + "px";
      box.style.top = r.top / zoom + "px";
      box.style.bottom = "auto";
      box.setPointerCapture(e.pointerId);
      box.classList.add("dragging");
    });
    box.addEventListener("pointermove", e => {
      if (!dragging) return;
      const maxX = (innerWidth - 80) / zoom;
      const maxY = (innerHeight - 40) / zoom;
      const nx = Math.max(6, Math.min(maxX, ox + (e.clientX - sx) / zoom));
      const ny = Math.max(6, Math.min(maxY, oy + (e.clientY - sy) / zoom));
      box.style.left = nx + "px";
      box.style.top = ny + "px";
    });
    const stop = () => { dragging = false; box.classList.remove("dragging"); };
    box.addEventListener("pointerup", stop);
    box.addEventListener("pointercancel", stop);
    deskBox = box;
    return box;
  }

  function paintDesk(cur: string, next: string) {
    if (!deskBox) return;
    const c = deskBox.querySelector(".dl-cur");
    const n = deskBox.querySelector(".dl-next");
    if (c) c.textContent = cur || "♪";
    if (n) n.textContent = next || "";
  }

  function setDesk(on: boolean) {
    deskOn = on;
    localStorage.setItem(DESK_KEY, on ? "1" : "0");
    $$("[data-action='lyrics-desk']").forEach(b => b.classList.toggle("on", on));
    if (on) {
      const box = ensureDeskBox();
      box.hidden = false;
      if (!box.style.left) { box.style.left = "28px"; box.style.top = ""; box.style.bottom = "96px"; }
      paintLyric();
    } else if (deskBox) {
      deskBox.hidden = true;
    }
  }

  function initDeskLyrics() {
    deskOn = localStorage.getItem(DESK_KEY) === "1";
    if (deskOn) setDesk(true);
  }

  function paintLyric(time) {
    const box = document.querySelector('[data-bind="lyrics"]');
    const lines = box && box.querySelector(".lyric-lines");
    if (!lines || !lyrics.length) return;
    let lo = 0, hi = lyrics.length - 1, idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lyrics[mid].t <= time + 0.15) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    const active = idx >= 0 ? lyrics[idx] : null;
    paintDesk(active ? active.text : "♪", idx >= 0 && lyrics[idx + 1] ? lyrics[idx + 1].text : "");
    if (active && active.words) {
      let last = -1;
      for (let k = 0; k < active.words.length; k++) if (active.words[k].t <= time + 0.05) last = k;
      const el = lines.querySelector(`p[data-lyric="${idx}"]`);
      if (el) el.querySelectorAll(".lw").forEach((w, k) => w.classList.toggle("sung", k <= last));
    }
    if (idx === lyricIndex) return;
    lyricIndex = idx;
    const prev = lines.querySelector("p.on");
    if (prev) prev.classList.remove("on");
    const cur = idx >= 0 ? lines.querySelector(`p[data-lyric="${idx}"]`) : null;
    if (cur) cur.classList.add("on");
    if (cur && Date.now() > lyricLockUntil) {
      const top = cur.offsetTop - lines.clientHeight / 2 + cur.offsetHeight / 2;
      lines.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    }
  }

  function setPlayIcons() {
    const on = isPlaying();
    $$('[data-bind="playIcon"]').forEach(el => {
      const use = el.tagName.toLowerCase() === "use" ? el : el.querySelector("use");
      if (use) use.setAttribute("href", on ? "#i-pause" : "#i-play");
    });
    $$('[data-action="play"]').forEach(btn => {
      btn.setAttribute("aria-label", on ? "暂停" : "播放");
      btn.classList.toggle("is-playing", on);
    });
    $$(".player-state").forEach(el => el.innerHTML = on ? "<i></i> STREAMING" : "<i></i> PAUSED");
  }

  function paintArt(t) {
    $$('[data-bind="art"]').forEach(el => {
      const has = !!(t && t.cover);
      el.classList.toggle("has-cover", has);
      if (has) {
        el.style.background = `linear-gradient(160deg, rgba(0,0,0,.08), rgba(0,0,0,.55)), url("${t.cover}") center / cover`;
      }
    });
  }
  function renderEmptyPlayer() {
    $$('[data-bind="title"]').forEach(el => el.textContent = "—");
    $$('[data-bind="artist"]').forEach(el => el.textContent = "音乐盒");
    $$('[data-bind="time"]').forEach(el => el.textContent = "0:00 / 0:00");
    $$('[data-bind="progress"]').forEach(el => el.style.width = "0%");
    $$('[data-bind="playlistItems"]').forEach(box => {
      box.innerHTML = '<p class="playlist-empty">曲库还是空的，等站长放点歌进来。</p>';
    });
    renderLyrics();
    setPlayIcons();
  }

  function renderPlayer() {
    const t = tracks[trackIndex];
    if (!t) { renderEmptyPlayer(); return; }
    $$('[data-bind="title"]').forEach(el => el.textContent = t.title || "—");
    $$('[data-bind="artist"]').forEach(el => el.textContent = t.artist || "DaZiDian");
    paintArt(t);
    const dur = audio.duration && Number.isFinite(audio.duration) ? audio.duration : (t.duration || 0);
    const cur = audio.currentTime || 0;
    $$('[data-bind="time"]').forEach(el => el.textContent = `${fmt(cur)} / ${fmt(dur)}`);
    $$('[data-bind="progress"]').forEach(el => el.style.width = `${dur ? Math.min(100, (cur / dur) * 100) : 0}%`);
    renderPlaylist();
    setPlayIcons();
  }

  /* ---------- playlists (per-user, stored server side) ---------- */
  type PlaylistView = { id: string; name: string; songs: number; created_at: string };
  let playlists: PlaylistView[] = [];
  let plTab: "library" | "mine" = "library";
  let plOpen: string | null = null;
  let plOpenSongs: any[] = [];

  async function plFetch(path: string, opts: RequestInit = {}) {
    const auth = readAuth();
    const headers: Record<string, string> = { "Content-Type": "application/json", ...(opts.headers as any || {}) };
    if (auth && auth.token) headers.Authorization = "Bearer " + auth.token;
    const res = await fetch(path, { ...opts, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data && (data.error || data.message)) || String(res.status));
    return data;
  }

  async function refreshPlaylists() {
    const auth = readAuth();
    if (!auth || !auth.token) { playlists = []; renderPlaylist(); return; }
    try {
      const d = await plFetch("/api/go/site/playlists");
      playlists = d.playlists || [];
    } catch {
      playlists = [];
    }
    renderPlaylist();
  }

  async function openPlaylist(id: string) {
    try {
      const d = await plFetch("/api/go/site/playlists/" + encodeURIComponent(id));
      plOpen = id;
      plOpenSongs = d.songs || [];
    } catch {
      toast("打开歌单失败");
      return;
    }
    renderPlaylist();
  }

  function playlistHint(text: string) {
    $$('[data-pl-hint]').forEach(el => { el.textContent = text; (el as HTMLElement).hidden = !text; });
  }

  function renderPlaylist() {
    const auth = readAuth();
    const logged = !!(auth && auth.token);
    $$("[data-pl-tab]").forEach(b => b.classList.toggle("on", (b as HTMLElement).dataset.plTab === plTab));
    let html = "";
    if (plTab === "library") {
      if (!tracks.length) {
        html = '<p class="playlist-empty">曲库还是空的，等站长放点歌进来。</p>';
      } else {
        html = tracks.map((x, i) => `<div class="playlist-row"><button class="playlist-item ${i === trackIndex ? "on" : ""}" data-track="${i}"><span>${esc(x.title || "—")}</span><small>${fmt(x.duration || 0)}</small></button><button class="pl-icon" data-pl-add="${x.id}" aria-label="加入歌单" title="加入歌单"><svg class="icon"><use href="#i-plus" /></svg></button></div>`).join("");
      }
      const target = plOpen ? playlists.find(p => p.id === plOpen) : null;
      playlistHint(logged ? (target ? "点 ＋ 加入歌单：" + target.name : "先到「我的歌单」选一个歌单，再点 ＋ 加入") : "登录后可以创建歌单、收藏曲目");
    } else if (!logged) {
      html = '<p class="playlist-empty">登录后就能创建自己的歌单。</p>';
      playlistHint("");
    } else if (!plOpen) {
      html = playlists.length
        ? playlists.map(p => `<div class="pl-row"><button class="pl-open" data-pl-open="${p.id}"><span>${esc(p.name)}</span><small>${p.songs} 首</small></button><button class="pl-icon danger" data-pl-del="${p.id}" aria-label="删除歌单"><svg class="icon"><use href="#i-close" /></svg></button></div>`).join("")
        : '<p class="playlist-empty">还没有歌单，点右上角 ＋ 新建一个。</p>';
      playlistHint(playlists.length ? "" : "");
    } else {
      const cur = playlists.find(p => p.id === plOpen);
      html = `<div class="pl-head"><button class="pl-back" data-pl-back aria-label="返回歌单列表">←</button><strong>${esc(cur ? cur.name : "歌单")}</strong><small>${plOpenSongs.length} 首</small></div>`;
      html += plOpenSongs.length
        ? plOpenSongs.map(t => {
            const i = tracks.findIndex(x => x.id === t.id);
            return `<div class="playlist-row"><button class="playlist-item ${i === trackIndex ? "on" : ""}" ${i >= 0 ? `data-track="${i}"` : "disabled"}><span>${esc(t.title || "—")}</span><small>${fmt(t.duration || 0)}</small></button><button class="pl-icon danger" data-pl-rm="${t.id}" aria-label="移出歌单"><svg class="icon"><use href="#i-close" /></svg></button></div>`;
          }).join("")
        : '<p class="playlist-empty">这个歌单还没有歌。</p>';
      playlistHint("");
    }
    $$('[data-bind="playlistItems"]').forEach(box => { box.innerHTML = html; });
  }

  function bindPlaylistUI() {
    $$("[data-pl-tab]").forEach(btn => {
      btn.addEventListener("click", () => {
        plTab = ((btn as HTMLElement).dataset.plTab as "library" | "mine") || "library";
        renderPlaylist();
        if (plTab === "mine") void refreshPlaylists();
      });
    });
    $$("[data-pl-new]").forEach(btn => {
      btn.addEventListener("click", () => {
        const auth = readAuth();
        if (!auth || !auth.token) { toast("登录后才能新建歌单"); return; }
        $$("[data-pl-form]").forEach(f => { (f as HTMLElement).hidden = false; });
        const input = document.querySelector("[data-pl-name]") as HTMLInputElement | null;
        if (input) setTimeout(() => input.focus(), 30);
      });
    });
    $$("[data-pl-form]").forEach(form => {
      (form as HTMLFormElement).addEventListener("submit", async e => {
        e.preventDefault();
        const input = document.querySelector("[data-pl-name]") as HTMLInputElement | null;
        const name = (input && input.value || "").trim();
        if (!name) { toast("给歌单起个名字"); return; }
        try {
          const p = await plFetch("/api/go/site/playlists", { method: "POST", body: JSON.stringify({ name }) });
          if (input) input.value = "";
          $$("[data-pl-form]").forEach(f => { (f as HTMLElement).hidden = true; });
          plTab = "mine";
          await refreshPlaylists();
          void openPlaylist(p.id);
          toast("歌单已创建：" + name);
        } catch (err) {
          toast("创建失败：" + (err as Error).message);
        }
      });
    });
  }

    function loadTrack(i, autoplay) {
    if (!tracks.length) { renderEmptyPlayer(); return; }
    trackIndex = (i + tracks.length) % tracks.length;
    const t = tracks[trackIndex];
    audio.src = t.src || "";
    lyrics = parseLrc(t.lyrics);
    lyricIndex = -1;
    renderLyrics();
    renderPlayer();
    if (autoplay) play();
  }

  function play() {
    if (!tracks.length || !audio.src) return;
    const p = audio.play();
    if (p && p.catch) p.catch(() => {});
  }
  function pause() { audio.pause(); }
  function togglePlay() { isPlaying() ? pause() : play(); }
  function moveTrack(dir) { loadTrack(trackIndex + dir, isPlaying()); }

  audio.addEventListener("timeupdate", () => { renderPlayer(); paintLyric(audio.currentTime || 0); });
  audio.addEventListener("loadedmetadata", renderPlayer);
  audio.addEventListener("play", renderPlayer);
  audio.addEventListener("pause", renderPlayer);
  audio.addEventListener("ended", () => {
    if (loop) { audio.currentTime = 0; play(); }
    else loadTrack(trackIndex + 1, true);
  });
  renderPlayer();

  /* volume: persisted in localStorage, mute keeps the previous level */
  const VOL_KEY = "v2_volume";
  function paintVol() {
    const muted = audio.muted || audio.volume === 0;
    const use = document.querySelector('[data-bind="volIcon"] use');
    if (use) use.setAttribute("href", muted ? "#i-mute" : "#i-vol");
    const btn = document.querySelector('[data-bind="volBtn"]');
    if (btn) btn.setAttribute("aria-label", muted ? "取消静音" : "静音");
    const input = document.querySelector('[data-bind="volume"]');
    if (input) input.value = String(Math.round(audio.volume * 100));
  }
  function toggleMute() {
    audio.muted = !audio.muted;
    if (!audio.muted && audio.volume === 0) { audio.volume = 0.6; localStorage.setItem(VOL_KEY, "0.6"); }
    paintVol();
  }
  function initVolume() {
    const rawVol = localStorage.getItem(VOL_KEY);
    let v = rawVol === null ? 0.85 : Number(rawVol);
    if (!Number.isFinite(v) || v < 0 || v > 1) v = 0.85;
    audio.volume = v;
    audio.muted = false;
    const input = document.querySelector('[data-bind="volume"]');
    if (input) {
      input.addEventListener("input", () => {
        const next = Math.max(0, Math.min(1, Number(input.value) / 100));
        audio.volume = next;
        audio.muted = next === 0;
        localStorage.setItem(VOL_KEY, String(next));
        paintVol();
      });
    }
    const btn = document.querySelector('[data-bind="volBtn"]');
    if (btn) btn.addEventListener("click", toggleMute);
    const lines = document.querySelector('[data-bind="lyrics"] .lyric-lines');
    if (lines) {
      ["wheel", "touchstart", "pointerdown"].forEach(evt => lines.addEventListener(evt, () => { lyricLockUntil = Date.now() + 4000; }, { passive: true }));
      lines.addEventListener("click", e => {
        const p = e.target.closest("p[data-t]");
        if (!p) return;
        audio.currentTime = Number(p.dataset.t) || 0;
        lyricLockUntil = 0;
        const top = p.offsetTop - lines.clientHeight / 2 + p.offsetHeight / 2;
        lines.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
        if (audio.paused) play();
      });
    }
    paintVol();
  }

  initVolume();
  initDeskLyrics();
  bindPlaylistUI();
  renderPlaylist();

  async function loadSongs() {
    let list = [];
    try {
      const res = await fetch("/api/go/site/music", { headers: { Accept: "application/json" } });
      if (res.ok) list = (await res.json()).songs || [];
    } catch { /* API offline: fall back to the bundled snapshot */ }
    if (!list.length) {
      try {
        const res = await fetch("/data/music.json", { headers: { Accept: "application/json" } });
        if (res.ok) list = (await res.json()).songs || [];
      } catch { /* ignore */ }
    }
    tracks = list.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    tracks.forEach((t, i) => { if (t.order == null) t.order = i; });
    if (tracks.length) loadTrack(0, false);
    else renderEmptyPlayer();
  }

  /* ---------- modal ---------- */
  let lastFocus = null;
  function openModal(id) {
    const modal = document.getElementById(`modal-${id}`);
    if (!modal) return;
    lastFocus = document.activeElement;
    closeMenu();
    $$(".modal.open").forEach(m => { if (m !== modal) m.classList.remove("open"); });
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("menu-open");
    const focusable = modal.querySelector("input, textarea, button");
    if (focusable) setTimeout(() => focusable.focus(), 50);
  }
  function closeModals() {
    $$(".modal.open").forEach(m => {
      m.classList.remove("open");
      m.setAttribute("aria-hidden", "true");
    });
    document.body.classList.remove("menu-open");
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  /* ---------- two-factor authentication (TOTP) ---------- */
  let pendingMfa = null; // { ticket, email } waiting for the 6 digit code
  const TWOFA_ISSUER = "DAZIDIAN's Blog";

  function ensureMfaMarkup() {
    if (document.getElementById("mfaBlock")) return;
    const panel = document.querySelector('#modal-account .tab-panel[data-panel="login"]');
    if (!panel) return;
    const block = document.createElement("div");
    block.className = "mfa-block";
    block.id = "mfaBlock";
    block.hidden = true;
    block.innerHTML = [
      '<h3>两步验证</h3>',
      '<p class="mfa-hint">两步验证已开启。输入 Authenticator 里的 6 位数字，或任意一个恢复码。</p>',
      '<input class="mfa-input" id="mfaCode" inputmode="numeric" autocomplete="one-time-code" placeholder="123456 / XXXX-XXXX-XXXX-XXXX">',
      '<button class="btn primary wide" id="mfaSubmit" type="button">验证并登录</button>',
      '<button class="forgot" id="mfaBack" type="button">返回重新输入密码</button>',
    ].join("");
    panel.appendChild(block);
    block.querySelector("#mfaSubmit").addEventListener("click", () => submitMfa());
    block.querySelector("#mfaCode").addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); submitMfa(); }
    });
    block.querySelector("#mfaBack").addEventListener("click", () => { pendingMfa = null; hideMfaStep(); });
  }

  function showMfaStep() {
    ensureMfaMarkup();
    const panel = document.querySelector('#modal-account .tab-panel[data-panel="login"]');
    const card = document.querySelector('#modal-account .account-card');
    const block = document.getElementById("mfaBlock");
    if (!panel || !block) return;
    panel.classList.add("mfa-mode");
    card?.classList.add("mfa-mode");
    block.hidden = false;
    const input = $("#mfaCode");
    if (input) { input.value = ""; setTimeout(() => input.focus(), 60); }
  }

  function hideMfaStep() {
    const panel = document.querySelector('#modal-account .tab-panel[data-panel="login"]');
    if (panel) panel.classList.remove("mfa-mode");
    document.querySelector('#modal-account .account-card')?.classList.remove("mfa-mode");
    const block = document.getElementById("mfaBlock");
    if (block) block.hidden = true;
  }

  async function submitMfa() {
    if (!pendingMfa) return;
    const code = String($("#mfaCode")?.value || "").trim();
    if (!code) { toast("请输入验证码"); return; }
    try {
      const record = await apiTwoFAVerify(pendingMfa.ticket, code);
      pendingMfa = null;
      setAuth(record);
      hideMfaStep();
      renderAuth();
      closeModals();
      toast(record.role === "owner" ? "站长账户已登录" : "登录成功，欢迎回来");
    } catch (error) {
      toast(describeAuthError(error));
    }
  }

  async function makeQr(text: string) {
    /* qrcode 的浏览器入口是 toCanvas(canvas, text, opts)；直接 toDataURL(text, opts)
       会把它当成 canvas 参数，返回 undefined，页面上就是一张破图 */
    const mod = await import("qrcode");
    const QRCode = (mod as any).default || mod;
    const canvas = document.createElement("canvas");
    await QRCode.toCanvas(canvas, text, {
      margin: 1,
      width: 220,
      color: { dark: "#1d241bff", light: "#fbf8efff" },
    });
    return canvas.toDataURL("image/png");
  }

  function ensureTwofaModal() {
    if (document.getElementById("modal-twofa")) return;
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.id = "modal-twofa";
    modal.setAttribute("aria-hidden", "true");
    modal.innerHTML = `
      <div class="modal-card twofa-card" role="dialog" aria-modal="true" aria-label="两步验证">
        <button class="modal-close" data-close aria-label="关闭"><svg class="icon"><use href="#i-close"></use></svg></button>
        <div class="modal-brand"><span class="mono">SECURITY / 两步验证</span><span class="badge-mini">2FA</span></div>
        <div id="twofaBody"></div>
      </div>`;
    document.body.appendChild(modal);
    modal.addEventListener("click", e => {
      if (e.target.closest("[data-close]") || e.target === modal) closeModals();
    });
  }

  async function openTwofa() {
    ensureTwofaModal();
    openModal("twofa");
    await renderTwofaStatus();
  }

  async function renderTwofaStatus() {
    const body = $("#twofaBody");
    if (!body) return;
    const auth = getAuth();
    if (!auth || !auth.token) {
      body.innerHTML = '<p class="twofa-note">请先登录后再管理两步验证。</p>';
      return;
    }
    body.innerHTML = '<p class="twofa-note">正在读取状态…</p>';
    try {
      const status = await apiTwoFAStatus(auth.token);
      if (status.enabled) {
        body.innerHTML = `
          <div class="twofa-state on"><b>已开启</b><span class="twofa-tag">ON</span></div>
          <p class="twofa-note">每次登录需要一个 ${esc(TWOFA_ISSUER)} 的 6 位动态验证码。剩余恢复码：<b>${status.recovery_left}</b> 个。</p>
          <div class="twofa-actions"><button class="btn ghost" id="twofaDisableStart" type="button">关闭两步验证</button></div>`;
        $("#twofaDisableStart")?.addEventListener("click", renderTwofaDisable);
      } else {
        body.innerHTML = `
          <div class="twofa-state"><b>未开启</b><span class="twofa-tag">OFF</span></div>
          <p class="twofa-note">开启后，登录需要密码 + Authenticator 动态码，并生成 10 个一次性恢复码。</p>
          <div class="twofa-actions"><button class="btn primary" id="twofaSetup" type="button">启用两步验证</button></div>`;
        $("#twofaSetup")?.addEventListener("click", startTwofaSetup);
      }
    } catch (error) {
      body.innerHTML = `<p class="twofa-note">${esc(describeAuthError(error))}</p>`;
    }
  }

  async function startTwofaSetup() {
    const auth = getAuth();
    const body = $("#twofaBody");
    if (!auth || !auth.token || !body) return;
    body.innerHTML = '<p class="twofa-note">正在生成密钥…</p>';
    try {
      const setup = await apiTwoFASetup(auth.token);
      const qr = await makeQr(setup.otpauth).catch(() => "");
      body.innerHTML = `
        <p class="twofa-note">用 Microsoft / Google Authenticator 扫描二维码，或手动输入下面的密钥。</p>
        ${qr
          ? `<div class="twofa-qr"><img alt="TOTP 二维码" src="${qr}"></div>`
          : `<p class="twofa-note dim">二维码生成失败，请改用下面的手动密钥添加。</p>`}
        <code class="twofa-secret">${esc(String(setup.secret).replace(/(.{4})/g, "$1 ").trim())}</code>
        <p class="twofa-note dim">应用名：${esc(setup.issuer)} · 账户：${esc(setup.account)}</p>
        <label class="field"><span>输入 Authenticator 里的 6 位数字</span><input id="twofaCode" inputmode="numeric" autocomplete="one-time-code" placeholder="123456"></label>
        <div class="twofa-actions">
          <button class="btn primary" id="twofaEnable" type="button">确认开启</button>
          <button class="btn ghost" id="twofaCancel" type="button">取消</button>
        </div>`;
      $("#twofaCancel")?.addEventListener("click", () => renderTwofaStatus());
      $("#twofaEnable")?.addEventListener("click", async () => {
        const code = String($("#twofaCode")?.value || "").trim();
        if (!code) { toast("请输入验证码"); return; }
        try {
          const result = await apiTwoFAEnable(auth.token, code);
          body.innerHTML = `
            <div class="twofa-state on"><b>已开启</b><span class="twofa-tag">ON</span></div>
            <p class="twofa-note">恢复码只显示这一次。请抄写或打印后离线保存，每个只能使用一次。</p>
            <ul class="recovery-list">${result.recovery_codes.map(c => `<li>${esc(c)}</li>`).join("")}</ul>
            <div class="twofa-actions"><button class="btn primary" id="twofaDone" type="button">我已保存</button></div>`;
          $("#twofaDone")?.addEventListener("click", () => renderTwofaStatus());
          toast("两步验证已开启");
        } catch (error) {
          toast(describeAuthError(error));
        }
      });
    } catch (error) {
      body.innerHTML = `<p class="twofa-note">${esc(describeAuthError(error))}</p>`;
    }
  }

  function renderTwofaDisable() {
    const body = $("#twofaBody");
    const auth = getAuth();
    if (!body || !auth || !auth.token) return;
    body.innerHTML = `
      <p class="twofa-note">关闭前请验证身份：输入当前的 6 位动态码，或一个恢复码。</p>
      <label class="field"><span>验证码 / 恢复码</span><input id="twofaDisableCode" inputmode="numeric" autocomplete="one-time-code" placeholder="123456"></label>
      <div class="twofa-actions">
        <button class="btn danger" id="twofaDisable" type="button">确认关闭</button>
        <button class="btn ghost" id="twofaCancelDisable" type="button">取消</button>
      </div>`;
    $("#twofaCancelDisable")?.addEventListener("click", () => renderTwofaStatus());
    $("#twofaDisable")?.addEventListener("click", async () => {
      const code = String($("#twofaDisableCode")?.value || "").trim();
      if (!code) { toast("请输入验证码"); return; }
      try {
        await apiTwoFADisable(auth.token, code);
        toast("两步验证已关闭");
        await renderTwofaStatus();
      } catch (error) {
        toast(describeAuthError(error));
      }
    });
  }

  /* ---------- auth / account menu ---------- */
  const accountBtn = $("#accountBtn");
  const accountMenu = $("#accountMenu");
  const adminMenuItem = $("#adminMenuItem");
  const menuName = $("#menuName");
  const menuRole = $("#menuRole");

  function closeAccountMenu() {
    if (!accountMenu) return;
    accountMenu.classList.remove("on");
    accountMenu.setAttribute("aria-hidden", "true");
    accountBtn?.setAttribute("aria-expanded", "false");
  }

  function consumeClaimReturn() {
    const params = new URLSearchParams(location.search);
    const hashRaw = location.hash.replace(/^#/, "");
    const hi = hashRaw.indexOf("?");
    const hashPath = hi >= 0 ? hashRaw.slice(0, hi) : hashRaw;
    const hashParams = new URLSearchParams(hi >= 0 ? hashRaw.slice(hi + 1) : "");
    const flag = params.get("claimed") || hashParams.get("claimed");
    if (!flag) return;
    if (flag === "1") toast("友链认领成功，现在可以编辑资料了");
    else if (flag === "expired") toast("认领链接已过期，请重新发送");
    else toast("认领链接无效或已被使用");
    params.delete("claimed");
    hashParams.delete("claimed");
    const qs = params.toString();
    const hq = hashParams.toString();
    history.replaceState(
      null,
      "",
      location.pathname + (qs ? "?" + qs : "") + "#" + hashPath + (hq ? "?" + hq : "")
    );
  }

  function consumeVerifyReturn() {
    const params = new URLSearchParams(location.search);
    const flag = params.get("verified");
    const changed = params.get("email_changed");
    if (changed) {
      params.delete("email_changed");
      if (changed === "1") {
        localStorage.removeItem("v2_auth");
        renderAuth();
        toast("邮箱已更新，请用新邮箱重新登录");
        setTimeout(() => openModal("account"), 400);
      } else if (changed === "expired") {
        toast("换绑链接已过期，请重新发送");
      } else {
        toast("换绑链接无效或已被使用");
      }
      const qs2 = params.toString();
      history.replaceState(null, "", location.pathname + (qs2 ? "?" + qs2 : "") + location.hash);
      return;
    }
    if (!flag) return;
    if (flag === "1") toast("邮箱验证成功，欢迎回来");
    else if (flag === "expired") toast("验证链接已过期，请重新发送");
    else toast("验证链接无效或已使用");
    params.delete("verified");
    const qs = params.toString();
    history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
  }

  function renderAuth() {
    const auth = getAuth();
    if (accountBtn) {
      if (auth) {
        accountBtn.classList.add("is-auth");
        accountBtn.innerHTML = `<img class="account-avatar" src="/assets/avatar.jpg" alt=""><i class="account-caret"></i>`;
        accountBtn.setAttribute("aria-label", `${auth.role === "owner" ? "站长" : "注册用户"}菜单`);
      } else {
        accountBtn.classList.remove("is-auth");
        accountBtn.innerHTML = `<svg class="icon"><use href="#i-user"/></svg><span>登录</span>`;
        accountBtn.setAttribute("aria-label", "登录 / 注册");
      }
    }
    if (menuName) menuName.textContent = auth ? (auth.name || (auth.role === "owner" ? "DaZiDian" : auth.email.split("@")[0])) : "游客";
    if (menuRole) menuRole.textContent = auth ? (auth.role === "owner" ? "OWNER / 站长" : "MEMBER / 注册用户") : "GUEST";
    if (adminMenuItem) adminMenuItem.hidden = !auth || auth.role !== "owner";
    const resendBtn = $("#resendVerifyBtn");
    if (resendBtn) resendBtn.hidden = !auth || auth.verified !== false;
    if (galleryApiRef) galleryApiRef.render();
    closeAccountMenu();
  }

  async function consumeOAuthReturn() {
    const params = new URLSearchParams(location.search);
    const provider = params.get("oauth");
    if (!provider) return;
    const token = params.get("token") || "";
    const mfa = params.get("mfa") || "";
    const reason = params.get("reason") || "";
    params.delete("oauth");
    params.delete("token");
    params.delete("mfa");
    params.delete("reason");
    const query = params.toString();
    history.replaceState(null, "", location.pathname + (query ? "?" + query : "") + location.hash);
    if (provider === "error") {
      const friendly: Record<string, string> = {
        not_configured: "这个登录方式还没配置好",
        provider_not_supported: "这个登录方式还在接入",
        state_missing: "登录状态已过期，请重新点一次",
        state_mismatch: "登录状态校验失败，请重试",
        exchange_failed: "第三方返回异常，请重试",
        email_missing: "没拿到邮箱，换一个账号试试",
        identity_bound: "这个第三方账号已经绑定到另一个邮箱",
        provider_bound: "这个邮箱已经绑定了另一个同平台账号，请先解绑",
      };
      toast((friendly[reason] || "第三方登录未完成") + (friendly[reason] ? "" : "：" + (reason || "已取消")));
      return;
    }
    if (mfa) {
      pendingMfa = { ticket: mfa, email: "" };
      ensureMfaMarkup();
      openModal("account");
      showMfaStep();
      toast("请输入两步验证码");
      return;
    }
    if (!token) {
      toast("第三方登录未完成");
      return;
    }
    const me = await apiMe(token);
    if (!me) {
      toast("登录已失效，请重试");
      return;
    }
    writeAuth({ email: me.email, role: me.role === "owner" ? "owner" : "user", name: me.name, token, at: Date.now() });
    renderAuth();
    toast("登录成功");
  }
  function openAccountMenu() {
    if (!accountMenu) return;
    accountMenu.classList.add("on");
    accountMenu.setAttribute("aria-hidden", "false");
    accountBtn?.setAttribute("aria-expanded", "true");
  }

  function describeAuthError(error) {
    if (error instanceof AuthError) {
      if (error.status === 401) return "邮箱或密码不正确";
      return error.message || "登录失败，请稍后再试";
    }
    return "认证服务未启动，请先运行 pnpm run api:go";
  }

  async function signIn(email) {
    const clean = String(email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) { toast("请输入有效邮箱"); return false; }
    let record = null;
    if (authMode() === "demo") {
      record = demoSignIn(clean);
    } else {
      const password = $("#loginPassword")?.value || "";
      if (!password) { toast("请输入密码"); return false; }
      try {
        const result = await apiSignIn(clean, password);
        if (result.kind === "mfa") {
          pendingMfa = { ticket: result.ticket, email: result.email };
          ensureMfaMarkup();
          openModal("account");
          showMfaStep();
          toast("请输入两步验证码");
          return false;
        }
        record = result.record;
      } catch (error) {
        toast(describeAuthError(error));
        return false;
      }
    }
    if (!record) return false;
    setAuth(record);
    renderAuth();
    closeModals();
    if (record.verified === false) {
      toast("邮箱还没验证，验证邮件已重新发送");
      void apiResendVerify(record.email).catch(() => {});
    } else {
      toast(record.role === "owner" ? "站长账户已登录" : "登录成功，欢迎回来");
    }
    return true;
  }

  async function register() {
    const email = String($("#registerEmail")?.value || "").trim().toLowerCase();
    const name = String($("#registerName")?.value || "").trim();
    const password = String($("#registerPassword")?.value || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast("请输入有效邮箱"); return false; }
    if (password.length < 8) { toast("密码至少 8 位"); return false; }
    if (authMode() === "demo") {
      setAuth(demoSignIn(email)); renderAuth(); closeModals();
      toast("DEMO 模式：已直接登录");
      return true;
    }
    try {
      const record = await apiRegister(email, password, name);
      setAuth(record);
      renderAuth();
      closeModals();
      toast("账户已创建，验证邮件已发送到 " + email + "，请点邮件里的链接激活");
      return true;
    } catch (error) {
      toast(describeAuthError(error));
      return false;
    }
  }

  async function forgotPassword() {
    const email = String($("#loginEmail")?.value || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast("先填写注册邮箱"); return; }
    try {
      const result = await apiForgot(email);
      toast(result.message || "如果该邮箱已注册，我们已发送重置邮件");
    } catch (error) {
      toast(describeAuthError(error));
    }
  }

  accountBtn?.addEventListener("click", () => {
    if (getAuth()) {
      accountMenu?.classList.contains("on") ? closeAccountMenu() : openAccountMenu();
    } else {
      openModal("account");
    }
  });

  $("#loginSubmit")?.addEventListener("click", () => {
    const input = $("#loginEmail");
    signIn(input?.value);
  });

  $("#registerSubmit")?.addEventListener("click", () => { register(); });

  $("#loginPassword")?.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); signIn($("#loginEmail")?.value); }
  });

  $$(".forgot").forEach(button => {
    button.addEventListener("click", e => { e.preventDefault(); forgotPassword(); });
  });

  const oauthReady = {};
  async function loadOAuthProviders() {
    try {
      const res = await fetch("/api/meta/oauth", { headers: { Accept: "application/json" } });
      if (!res.ok) return;
      const map = await res.json();
      $$(".oauth-row button").forEach(button => {
        const p = (button.dataset.provider || "").toLowerCase();
        if (!p) return;
        const ready = !!map[p];
        oauthReady[p] = ready;
        button.classList.toggle("not-ready", !ready);
        button.title = ready ? "" : "未配置：缺 " + p.toUpperCase() + "_CLIENT_ID / CLIENT_SECRET";
      });
    } catch { /* API offline, keep buttons enabled */ }
  }

  $$(".oauth-row button").forEach(button => {
    button.addEventListener("click", () => {
      const provider = (button.dataset.provider || "").toLowerCase();
      if (!provider) return;
      if (!["github", "microsoft", "google"].includes(provider)) {
        toast("这个登录方式还没有配置好");
        return;
      }
      if (oauthReady[provider] === false) {
        toast("这个登录方式还没配置好（缺 " + provider + " 的 Client ID）");
        return;
      }
      location.href = "/api/go/auth/oauth/" + provider + "/start?next=" + encodeURIComponent(location.hash || "#/home");
    });
  });

  void loadOAuthProviders();

  $("#twofaMenuBtn")?.addEventListener("click", () => {
    closeAccountMenu();
    openTwofa();
  });

  $("#resendVerifyBtn")?.addEventListener("click", async () => {
    const auth = readAuth();
    if (!auth) return;
    try {
      await apiResendVerify(auth.email);
      toast("验证邮件已发送到 " + auth.email);
      closeAccountMenu();
    } catch {
      toast("发送失败，请稍后再试");
    }
  });

  $("#signOutBtn")?.addEventListener("click", () => {
    setAuth(null);
    renderAuth();
    toast("已注销");
    location.href = "index.html#/home";
  });

  $$(".account-menu-item[href]").forEach(a => {
    a.addEventListener("click", e => {
      const href = a.getAttribute("href");
      if (!href) return;
      e.preventDefault();
      closeAccountMenu();
      // 用户中心 / 管理员后台是站内页面：只保留到达页的入站传送门，不再播放出站动画
      location.href = href;
    });
  });

  document.addEventListener("click", e => {
    if (!e.target.closest("#accountMenu") && !e.target.closest("#accountBtn")) closeAccountMenu();
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") { closeModals(); closeMenu(); closeAccountMenu(); }
  });

  /* ---------- global actions ---------- */
  document.addEventListener("click", e => {
    const actionEl = e.target.closest("[data-action]");
    if (actionEl) {
      const action = actionEl.dataset.action;
      if (action === "theme") toggleTheme();
      else if (action === "palette") cyclePalette();
      else if (action === "lang") toggleLang();
      else if (action === "menu") toggleMenu();
      else if (action === "side") toggleSide();
      else if (action === "top") window.scrollTo({ top: 0, behavior: "smooth" });
      else if (action === "play") togglePlay();
      else if (action === "prev") moveTrack(-1);
      else if (action === "next") moveTrack(1);
      else if (action === "loop") {
        loop = !loop;
        actionEl.classList.toggle("on", loop);
        toast(loop ? "循环播放：开" : "循环播放：关");
      } else if (action === "lyrics") {
        const d = $('[data-bind="lyrics"]');
        const p = $('[data-bind="playlist"]');
        if (d) d.classList.toggle("open");
        if (p) p.classList.remove("open");
      } else if (action === "playlist") {
        const d = $('[data-bind="lyrics"]');
        const p = $('[data-bind="playlist"]');
        if (p) p.classList.toggle("open");
        if (d) d.classList.remove("open");
      } else if (action === "lyrics-desk") {
        setDesk(!deskOn);
        toast(deskOn ? "桌面歌词已开启，可拖动" : "桌面歌词已关闭");
      } else if (action === "desk-close") {
        setDesk(false);
      } else if (action === "seek") {
        const rect = actionEl.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        if (dur && tracks.length) { audio.currentTime = dur * ratio; }
      }
      return;
    }

    const modalTrigger = e.target.closest("[data-modal]");
    if (modalTrigger) {
      e.preventDefault();
      openModal(modalTrigger.dataset.modal);
      return;
    }
    const scrollTrigger = e.target.closest("[data-scroll]");
    if (scrollTrigger) {
      e.preventDefault();
      const target = document.getElementById(scrollTrigger.dataset.scroll);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (e.target.closest("[data-close]") || e.target.classList.contains("modal")) {
      closeModals();
      return;
    }
    const plOpenBtn = (e.target as HTMLElement).closest("[data-pl-open]");
    if (plOpenBtn) { void openPlaylist((plOpenBtn as HTMLElement).dataset.plOpen || ""); return; }
    const plBackBtn = (e.target as HTMLElement).closest("[data-pl-back]");
    if (plBackBtn) { plOpen = null; plOpenSongs = []; renderPlaylist(); return; }
    const plDelBtn = (e.target as HTMLElement).closest("[data-pl-del]");
    if (plDelBtn) {
      const id = (plDelBtn as HTMLElement).dataset.plDel || "";
      plFetch("/api/go/site/playlists/" + encodeURIComponent(id), { method: "DELETE" })
        .then(() => { toast("歌单已删除"); if (plOpen === id) { plOpen = null; plOpenSongs = []; } return refreshPlaylists(); })
        .catch(err => toast("删除失败：" + err.message));
      return;
    }
    const plAddBtn = (e.target as HTMLElement).closest("[data-pl-add]");
    if (plAddBtn) {
      const auth = readAuth();
      if (!auth || !auth.token) { toast("登录后才能加入歌单"); return; }
      if (!plOpen) { toast("先到「我的歌单」选一个歌单"); return; }
      const songId = (plAddBtn as HTMLElement).dataset.plAdd || "";
      plFetch("/api/go/site/playlists/" + encodeURIComponent(plOpen) + "/songs", { method: "POST", body: JSON.stringify({ song_id: songId }) })
        .then(d => { toast(d && d.duplicated ? "这首歌已经在歌单里了" : "已加入歌单"); return openPlaylist(plOpen as string); })
        .catch(err => toast("加入失败：" + err.message));
      return;
    }
    const plRmBtn = (e.target as HTMLElement).closest("[data-pl-rm]");
    if (plRmBtn) {
      if (!plOpen) return;
      const sid = (plRmBtn as HTMLElement).dataset.plRm || "";
      plFetch("/api/go/site/playlists/" + encodeURIComponent(plOpen) + "/songs/" + encodeURIComponent(sid), { method: "DELETE" })
        .then(() => { toast("已移出歌单"); return openPlaylist(plOpen as string); })
        .catch(err => toast("移出失败：" + err.message));
      return;
    }
    const trackBtn = e.target.closest("[data-track]");
    if (trackBtn) {
      loadTrack(Number(trackBtn.dataset.track), true);
      return;
    }
    const tab = e.target.closest(".tab");
    if (tab && tab.dataset.tab) {
      const wrap = tab.closest(".modal-card") || document;
      $$(".tab", wrap).forEach(t => t.classList.toggle("on", t === tab));
      $$(".tab-panel", wrap).forEach(p => p.classList.toggle("on", p.dataset.panel === tab.dataset.tab));
      return;
    }
    const filter = e.target.closest(".filter");
    if (filter) {
      const row = filter.closest(".filter-row, .collection-tabs");
      if (row) $$(".filter", row).forEach(f => f.classList.toggle("on", f === filter));
      return;
    }
    const empty = e.target.closest('a[href="#"]');
    if (empty) e.preventDefault();
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      closeModals();
      closeMenu();
      const d = $('[data-bind="lyrics"]');
      const p = $('[data-bind="playlist"]');
      if (d) d.classList.remove("open");
      if (p) p.classList.remove("open");
    }
  });

  /* ---------- search ---------- */
  $$("[data-search-input]").forEach(input => {
    input.addEventListener("input", () => {
      const q = input.value.trim();
      const view = input.closest(".view");
      if (!view) return;
      const kind = view.id === "view-blog" ? "blog" : view.id === "view-diary" ? "diary" : "";
      if (kind) {
        listState[kind].q = q;
        listState[kind].page = 1;
        renderPostList(kind);
        return;
      }
      const needle = q.toLowerCase();
      $$("[data-search-item]", view).forEach(item => {
        item.style.display = !needle || item.textContent.toLowerCase().includes(needle) ? "" : "none";
      });
    });
  });

  /* ---------- textarea counter ---------- */
  $$("[data-counter]").forEach(ta => {
    const foot = ta.closest(".compose-card");
    const counter = foot && $(".counter", foot);
    if (!counter) return;
    const update = () => counter.textContent = `${ta.value.length} / 1024`;
    ta.addEventListener("input", update);
    update();
  });

  /* ---------- guestbook compose (real) ---------- */
  let captchaCode = "";
  function refreshCaptcha() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    captchaCode = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
    const el = $("#modal-guestbook .captcha .code");
    if (el) el.textContent = captchaCode.split("").join(" ");
  }
  refreshCaptcha();
  $("#modal-guestbook .captcha .refresh")?.addEventListener("click", refreshCaptcha);

  async function refreshGuestbook() {
    try {
      const msgs = await fetchMessages();
      liveMessages = msgs;
      renderGuestbook(msgs.filter(m => m.status === "approved"));
      renderMessageBars(msgs);
      $$("[data-message-count]").forEach(el => el.textContent = String(msgs.filter(m => m.status === "approved").length));
    } catch { /* offline */ }
  }

  async function publishGuestbook() {
    const ta = $("#guestbookText");
    const input = $("#modal-guestbook .captcha-input");
    const content = (ta?.value || "").trim();
    if (!content) { toast("留言不能为空"); return; }
    if (content.length > 1024) { toast("留言最多 1024 字"); return; }
    const typed = (input?.value || "").replace(/\s+/g, "").toUpperCase();
    if (typed !== captchaCode) { toast("验证码不正确"); return; }
    const btn = $("#modal-guestbook .modal-actions .btn.primary");
    if (btn?.hasAttribute("disabled")) return;
    btn?.setAttribute("disabled", "");
    try {
      const auth = getAuth();
      const saved = await postMessage({ nickname: auth?.name || "游客", content, email: auth?.email });
      toast(saved.status === "approved" ? "留言已发布" : "留言已提交，审核后展示");
      if (ta) ta.value = "";
      if (input) input.value = "";
      refreshCaptcha();
      closeModals();
      await refreshGuestbook();
    } catch {
      toast("发布失败，请稍后再试");
    } finally {
      btn?.removeAttribute("disabled");
    }
  }
  $("#modal-guestbook .modal-actions .btn.primary")?.addEventListener("click", publishGuestbook);

  /* ---------- friend application (real) ---------- */
  $("#modal-friend .modal-actions .btn.primary")?.addEventListener("click", async () => {
    const inputs = $$("#modal-friend .form-grid input");
    const name = (inputs[0]?.value || "").trim();
    const url = (inputs[1]?.value || "").trim();
    const email = (inputs[3]?.value || "").trim();
    const desc = ($("#modal-friend textarea")?.value || "").trim();
    if (!name || !url) { toast("请填写站点名称和链接"); return; }
    const btn = $("#modal-friend .modal-actions .btn.primary");
    if (btn?.hasAttribute("disabled")) return;
    btn?.setAttribute("disabled", "");
    try {
      await submitFriendApplication({ name, url, desc, email, message: desc });
      toast("申请已提交，等待站长审核");
      $$("#modal-friend input, #modal-friend textarea").forEach(el => { (el as HTMLInputElement).value = ""; });
      closeModals();
    } catch (error: any) {
      toast(error?.code === "duplicate_pending" ? "这个站点已经在审核中了" : "提交失败，请检查链接格式");
    } finally {
      btn?.removeAttribute("disabled");
    }
  });

  /* ---------- friend claim (real) ---------- */
  const claimSubmit = document.getElementById("claimSubmit");
  claimSubmit?.addEventListener("click", async () => {
    const email = (document.getElementById("claimEmail") as HTMLInputElement)?.value.trim() || "";
    const url = (document.getElementById("claimUrl") as HTMLInputElement)?.value.trim() || "";
    if (!email || !url) { toast("请填写申请时用的邮箱和站点链接"); return; }
    claimSubmit.setAttribute("disabled", "");
    try {
      const out = await claimFriend(email, url);
      toast(out.sent ? `认领邮件已发送到 ${out.to}` : "邮件未发出，请检查 SMTP 配置");
      closeModals();
    } catch (error: any) {
      toast(error?.code === "not_claimable"
        ? "没有找到匹配的友链申请，请确认邮箱和链接"
        : error?.code === "already_claimed" ? "这条友链已经被认领了"
        : error?.code === "email_and_url_required" ? "请填写申请时用的邮箱和站点链接"
        : "认领失败，请稍后再试");
    } finally {
      claimSubmit.removeAttribute("disabled");
    }
  });

  /* ---------- clock / uptime ---------- */
  function updateClock() {
    const now = new Date();
    const pad = n => String(n).padStart(2, "0");
    const text = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    // clock hands are rendered by updateClocks(); do not overwrite the face with text
    const start = new Date(2007, 2, 26);
    const days = Math.max(1, Math.floor((now - start) / 86400000));
    $$("[data-uptime]").forEach(el => el.textContent = days.toLocaleString("en-US"));
  }
  updateClock();
  setInterval(updateClock, 30000);

  /* ---------- typewriter ---------- */
  const phrases = [
    "Cybersecurity / 网络安全",
    "Minecraft Server Dev / 服务端开发",
    "Full Stack / 全栈工程",
    "Microsoft Student Ambassador / 微软学生大使",
    "Still building, still learning."
  ];
  const typeEl = $("#typeText");
  if (typeEl) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      typeEl.textContent = phrases[0];
    } else {
      let pi = 0, ci = phrases[0].length, deleting = false, wait = 36;
      typeEl.textContent = phrases[0];
      setInterval(() => {
        if (wait > 0) { wait--; return; }
        const target = phrases[pi];
        if (!deleting) {
          ci++;
          if (ci >= target.length) {
            ci = target.length;
            deleting = true;
            wait = 30;
          }
        } else {
          ci--;
          if (ci <= 0) {
            ci = 0;
            deleting = false;
            pi = (pi + 1) % phrases.length;
            wait = 8;
          }
        }
        typeEl.textContent = phrases[pi].slice(0, ci);
      }, 55);
    }
  }

  /* ---------- initial menu state ---------- */
  if (window.innerWidth > 1080) closeMenu();

  renderAuth();
  consumeOAuthReturn();
  consumeVerifyReturn();
  consumeClaimReturn();

  /* preview helper: ?modal=account|guestbook|friend&side=1&portal=1 */
  const previewParams = new URLSearchParams(location.search);
  if (previewParams.get("side") === "1") document.body.classList.add("side-open");
  if (previewParams.get("collapsed") === "1") setSideCollapsed(true);
  const previewModal = previewParams.get("modal") || (previewParams.get("login") === "1" ? "account" : "");
  if (previewModal) setTimeout(() => openModal(previewModal), 260);
  if (previewParams.get("portal") === "1") setTimeout(() => showEntryPortal(3000), 500);
  if (previewParams.get("entry") === "1") setTimeout(() => showEntryPortal(30000), 300);
  if (previewParams.get("denied") === "admin") setTimeout(() => toast("仅站长账户可访问管理员后台"), 500);
  if (previewParams.get("gif") === "1") setTimeout(showGifPreview, 300);
  if (previewParams.get("exit") === "1") setTimeout(() => showExitPortal("GitHub", 30000), 300);
  window.__compassReady = true;
}





























