/* console-live.js — hydrates the static console shells (admin.html / dashboard.html)
   from the Go API. No framework, no build step. */
(() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const mmdd = (d) => (d || "").slice(5, 10).replace("-", ".") || "--.--";

  const state = { auth: null, toastTimer: 0 };

  function readAuth() {
    try {
      const raw = JSON.parse(localStorage.getItem("v2_auth") || "null");
      const user = raw && (raw.user || raw.profile) ? (raw.user || raw.profile) : {};
      state.auth = raw
        ? {
            ...raw,
            ...user,
            role: (user && user.role) || raw.role || "user",
            name: user.name || raw.name || "",
            email: user.email || raw.email || "",
            token: raw.token || (user && user.token) || "",
          }
        : null;
    } catch {
      state.auth = null;
    }
    return state.auth;
  }

  function token() {
    return (state.auth && state.auth.token) || "";
  }

  async function api(path, init) {
    const headers = new Headers(init && init.headers);
    if (token()) headers.set("Authorization", "Bearer " + token());
    if (init && init.body) headers.set("Content-Type", "application/json");
    const res = await fetch(path, { ...init, headers });
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = { error: text }; }
    if (!res.ok) {
      const err = new Error((body && (body.message || body.error)) || "HTTP " + res.status);
      err.status = res.status;
      err.code = body && body.error;
      throw err;
    }
    return body;
  }

  function toast(text) {
    let el = $(".live-toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "live-toast";
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.classList.add("on");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove("on"), 2600);
  }

  function setText(sel, value) {
    $$(sel).forEach((el) => { el.textContent = value; });
  }

  function gate(message) {
    const main = $("main.main") || document.body;
    main.innerHTML = [
      '<section class="panel" style="margin:24px auto;max-width:560px">',
      '<div class="panel-head"><h2>需要登录</h2><span>AUTH / REQUIRED</span></div>',
      '<div class="panel-body" style="display:grid;gap:14px">',
      '<p style="margin:0;font-size:12px;line-height:1.9;color:var(--muted)">' + esc(message) + '</p>',
      '<div style="display:flex;gap:8px"><a class="action" style="flex:1;justify-content:center;text-decoration:none" href="/#/home">回到站点</a>',
      '<a class="action" style="flex:1;justify-content:center;text-decoration:none" href="/#/">打开账户菜单</a></div>',
      "</div></section>",
    ].join("");
  }

  function statusBadge(status) {
    if (status === "approved") return '<span class="badge">已通过</span>';
    if (status === "rejected") return '<span class="badge red">已拒绝</span>';
    return '<span class="badge warn">待审核</span>';
  }

  /* ---------------- admin ---------------- */

  async function initAdmin() {
    const auth = readAuth();
    if (!auth || auth.role !== "owner") {
      gate("这个后台只对站长开放。请先回到站点，用站长账户登录后再打开 /admin.html。");
      return;
    }
    setText("[data-admin-name]", auth.name || "DaZiDian");
    setText("[data-sync-time]", new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }));

    try {
      const stats = await api("/api/go/site/stats");
      setText("[data-stat-posts]", String(stats.posts));
      setText("[data-stat-posts-note]", `${stats.collections} 分类收藏`);
      setText("[data-stat-messages]", String(stats.messages));
      setText("[data-stat-messages-note]", `${stats.messages_pending} 待审核`);
      setText("[data-stat-friends]", String(stats.friends));
      setText("[data-stat-friends-note]", `${stats.apps_pending} 条申请待处理`);
      setText("[data-stat-collections]", String(stats.photos));
      setText("[data-stat-collections-note]", `${stats.collections} 个分类`);
      setText("[data-nav-posts]", String(stats.posts));
      setText("[data-nav-messages]", String(stats.messages));
      setText("[data-nav-friends]", String(stats.friends));
      setText("[data-nav-users]", String(stats.users || 0));
      await hydrateAdminPanels(stats);
    } catch (err) {
      toast("无法读取统计数据：" + err.message);
    }

    await Promise.all([loadAdminMessages(), loadAdminApplications(), loadUsersPanel(), loadMetaPanel(), loadPostsPanel(), loadCollectionsPanel(), loadFriendsPanel(), loadMusicPanel(), loadSettingsPanel()]);
    bindPostForm();
  bindMarkdownEditor();
    bindMusicForm();

    $$("[data-action='refresh']").forEach((btn) => btn.addEventListener("click", () => location.reload()));
    $$("[data-action='test-mail']").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          const out = await api("/api/go/notify/test", { method: "POST", body: "{}" });
          toast("测试邮件已发送 → " + out.to);
        } catch (err) {
          toast("发送失败：" + err.message);
        } finally {
          btn.disabled = false;
        }
      });
    });
    $$("[data-scroll-to]").forEach((btn) => {
      btn.addEventListener("click", () => $(btn.dataset.scrollTo)?.scrollIntoView({ behavior: "smooth", block: "start" }));
    });
  }

  async function hydrateAdminPanels(stats) {
    let posts = [];
    try { posts = await api("/api/posts"); } catch { posts = []; }
    const byMonth = new Map();
    posts.forEach((p) => {
      const key = String(p.date || "").slice(0, 7);
      if (key) byMonth.set(key, (byMonth.get(key) || 0) + 1);
    });
    const months = Array.from(byMonth.keys()).sort().slice(-8);
    const counts = months.map((m) => byMonth.get(m) || 0);
    const max = Math.max(1, ...counts);
    const chart = $(".chart");
    if (chart) {
      chart.innerHTML = counts.map((n) => `<i style="height:${Math.round((n / max) * 88) + 8}%" title="${n} 篇" aria-label="${n} 篇"></i>`).join("");
    }
    const labels = $(".chart-labels");
    if (labels) labels.innerHTML = months.map((m) => `<span>${esc(m.slice(2))}</span>`).join("");
    const legend = $(".legend");
    if (legend) legend.innerHTML = `<span><b>${posts.length}</b> POSTS</span><span><b>${stats.messages}</b> MESSAGES</span><span><b>${stats.friends}</b> FRIENDS</span>`;
    const chartHead = chart ? chart.closest(".panel") : null;
    if (chartHead) {
      const h = chartHead.querySelector(".panel-head h2"); if (h) h.textContent = "发布节奏";
      const sp = chartHead.querySelector(".panel-head span"); if (sp) sp.textContent = "PUBLISHING / BY MONTH";
      const foot = chartHead.querySelector(".panel-foot");
      if (foot) foot.innerHTML = `<span>POSTS: ${posts.length} / ${months.length} MONTHS</span><span>DATA: posts.json</span>`;
    }

    const started = performance.now();
    let apiMs = 0;
    try { await api("/api/go/health"); apiMs = Math.max(1, Math.round(performance.now() - started)); } catch { apiMs = -1; }
    const meters = $$(".meter");
    const rows = [
      ["API", apiMs > 0 ? `${apiMs} ms` : "离线", apiMs > 0 ? Math.min(100, apiMs * 2 + 8) : 0],
      ["POSTS", String(stats.posts), 60],
      ["MESSAGES", `${stats.messages} / ${stats.messages_pending} 待审`, stats.messages ? Math.min(100, stats.messages * 8) : 4],
      ["FRIENDS", String(stats.friends), Math.min(100, stats.friends * 10)],
      ["PHOTOS", String(stats.photos), Math.min(100, stats.photos * 2)],
    ];
    meters.forEach((row, i) => {
      const r = rows[i];
      if (!r) return;
      const spans = row.querySelectorAll("span");
      if (spans[0]) spans[0].textContent = r[0];
      const bar = row.querySelector(".bar i");
      if (bar) bar.style.width = r[2] + "%";
      const b = row.querySelector("b");
      if (b) b.textContent = r[1];
    });
    const statusPanel = meters[0] ? meters[0].closest(".panel") : null;
    if (statusPanel) {
      const foots = statusPanel.querySelectorAll('div[style*="justify-content:space-between"]');
      if (foots[0]) foots[0].innerHTML = `<span>LAST SYNC</span><span>${esc(new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }))}</span>`;
      if (foots[1]) foots[1].innerHTML = `<span>BUILD</span><span>VITE + REACT / V2.0.0</span>`;
    }
  }
  /* ---------- Markdown 编辑器：实时预览 + 工具栏 ---------- */
  let previewTimer = 0;

  function sanitizePreview(html) {
    const doc = new DOMParser().parseFromString('<div id="md-root">' + html + "</div>", "text/html");
    const root = doc.getElementById("md-root");
    if (!root) return "";
    root.querySelectorAll("script,iframe,object,embed,link,meta,style").forEach((n) => n.remove());
    root.querySelectorAll("*").forEach((el) => {
      [...el.attributes].forEach((attr) => {
        const name = attr.name.toLowerCase();
        const value = String(attr.value || "");
        if (name.startsWith("on")) el.removeAttribute(attr.name);
        else if ((name === "href" || name === "src") && /^\s*(javascript|data:text\/html)/i.test(value)) el.removeAttribute(attr.name);
      });
      if (el.tagName === "A") { el.setAttribute("target", "_blank"); el.setAttribute("rel", "noopener noreferrer"); }
    });
    return root.innerHTML;
  }

  function renderMarkdownPreview() {
    const ta = $("#postEditContent");
    const box = $("#postEditPreview");
    if (!ta || !box) return;
    const md = ta.value || "";
    if (!md.trim()) { box.innerHTML = '<p class="md-empty">预览会显示在这里。</p>'; return; }
    const marked = window.marked;
    if (!marked || typeof marked.parse !== "function") { box.textContent = md; return; }
    try {
      const html = marked.parse(md, { gfm: true, breaks: true });
      box.innerHTML = sanitizePreview(typeof html === "string" ? html : String(html));
    } catch (err) {
      box.innerHTML = '<p class="md-empty">渲染失败：' + esc(err.message) + "</p>";
    }
  }

  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderMarkdownPreview, 120);
  }

  function applyMarkdownTool(kind) {
    const ta = $("#postEditContent");
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const value = ta.value;
    const selected = value.slice(start, end);
    const wrap = (left, right, placeholder) => {
      const text = selected || placeholder;
      ta.value = value.slice(0, start) + left + text + right + value.slice(end);
      ta.selectionStart = start + left.length;
      ta.selectionEnd = start + left.length + text.length;
    };
    const prefixLines = (prefix) => {
      const lineStart = value.lastIndexOf("\n", start - 1) + 1;
      const block = value.slice(lineStart, end) || "";
      const lines = (block || "").split("\n");
      const next = lines.map((line) => prefix + line).join("\n");
      ta.value = value.slice(0, lineStart) + next + value.slice(end);
      ta.selectionStart = lineStart;
      ta.selectionEnd = lineStart + next.length;
    };
    if (kind === "bold") wrap("**", "**", "粗体");
    else if (kind === "italic") wrap("*", "*", "斜体");
    else if (kind === "code") wrap("`", "`", "code");
    else if (kind === "link") wrap("[", "](https://)", "链接文字");
    else if (kind === "quote") prefixLines("> ");
    else if (kind === "ul") prefixLines("- ");
    else if (kind === "ol") prefixLines("1. ");
    else if (kind === "h2") {
      const lineStart = value.lastIndexOf("\n", start - 1) + 1;
      ta.value = value.slice(0, lineStart) + "## " + value.slice(lineStart);
      ta.selectionStart = ta.selectionEnd = start + 3;
    } else if (kind === "hr") {
      ta.value = value.slice(0, start) + "\n\n---\n\n" + value.slice(end);
      ta.selectionStart = ta.selectionEnd = start + 6;
    }
    ta.focus();
    renderMarkdownPreview();
  }

  function bindMarkdownEditor() {
    const ta = $("#postEditContent");
    if (!ta) return;
    ta.addEventListener("input", schedulePreview);
    const tools = $("#postEditTools");
    if (tools) tools.addEventListener("click", (event) => {
      const btn = event.target.closest("button[data-md]");
      if (!btn) return;
      event.preventDefault();
      applyMarkdownTool(btn.dataset.md);
    });
    renderMarkdownPreview();
  }

  let editingSlug = "";

  function fillPostForm(post) {
    editingSlug = post ? String(post.slug || "") : "";
    const setVal = (sel, value) => { const el = $(sel); if (el) el.value = value == null ? "" : String(value); };
    setVal("#postEditTitle", post ? post.title : "");
    setVal("#postEditSlug", post ? post.slug : "");
    setVal("#postEditDate", post ? String(post.date || "").slice(0, 10) : new Date().toISOString().slice(0, 10));
    setVal("#postEditExcerpt", post ? post.excerpt : "");
    setVal("#postEditTags", post ? (post.tags || []).join(", ") : "");
    const status = $("#postEditStatus");
    if (status) status.value = post && post.status === "draft" ? "draft" : "published";
    setVal("#postEditContent", post ? post.content || "" : "");
    schedulePreview();
    setText("#postEditNote", post ? "正在编辑：" + post.slug : "新建文章（保存后立即出现在前台）");
  }

  async function loadPostsPanel() {
    const body = $("#adminPostRows");
    if (!body) return;
    let posts = [];
    try { posts = (await api("/api/go/admin/posts")).posts || []; }
    catch (err) { body.innerHTML = '<tr><td colspan="5" class="mini">读取失败：' + esc(err.message) + '</td></tr>'; return; }
    setText("#adminPostHead", "POSTS / " + posts.length);
    body.innerHTML = posts.map((p) => {
      const tags = Array.isArray(p.tags) ? p.tags.join(" / ") : "";
      return '<tr data-slug="' + esc(p.slug) + '"><td class="mono">' + esc(String(p.date || "").slice(0, 10)) + '</td><td><b>' + esc(p.title) + '</b><br><span class="mini">' + esc(p.slug) + '</span></td><td class="mini">' + esc(tags) + '</td><td>' + (p.status === "draft" ? '<span class="badge warn">草稿</span>' : '<span class="badge ok">已发布</span>') + '</td><td><button class="mini-btn" data-edit-post="' + esc(p.slug) + '">编辑</button> <button class="mini-btn" data-del-post="' + esc(p.slug) + '">删除</button> <a class="mini-btn" href="/#/blog/' + encodeURIComponent(p.slug) + '" target="_blank">查看</a></td></tr>';
    }).join("");

    $$("[data-edit-post]").forEach((btn) => btn.addEventListener("click", async () => {
      const slug = btn.dataset.editPost;
      try {
        const res = await api("/api/go/admin/posts/" + encodeURIComponent(slug));
        fillPostForm(res.post || { slug });
      } catch (err) {
        toast("读取失败：" + err.message);
      }
      const form = $("#postEditForm");
      if (form) { form.hidden = false; form.scrollIntoView({ behavior: "smooth", block: "center" }); }
    }));

    $$("[data-del-post]").forEach((btn) => btn.addEventListener("click", async () => {
      const slug = btn.dataset.delPost;
      /* 双击确认：第一次点变成「确认删除」，3 秒内再点才真正删，避免误触，
         也避免依赖浏览器原生 confirm 弹窗。 */
      if (btn.dataset.armed !== "1") {
        btn.dataset.armed = "1";
        btn.textContent = "确认删除";
        setTimeout(() => {
          if (!btn.isConnected) return;
          btn.dataset.armed = "";
          btn.textContent = "删除";
        }, 3000);
        return;
      }
      btn.disabled = true;
      try {
        await api("/api/go/admin/posts/" + encodeURIComponent(slug), { method: "DELETE" });
        toast("已删除：" + slug);
        await loadPostsPanel();
      } catch (err) {
        btn.disabled = false;
        toast("删除失败：" + err.message);
      }
    }));
  }

  function bindPostForm() {
    const form = $("#postEditForm");
    if (!form) return;
    const newBtn = $("#postNewBtn");
    if (newBtn) newBtn.addEventListener("click", () => {
      fillPostForm(null);
      form.hidden = false;
      form.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = $("#postEditTitle").value.trim();
      const content = $("#postEditContent").value;
      if (!title) return toast("标题不能为空");
      if (!content.trim()) return toast("正文不能为空");
      const tags = $("#postEditTags").value.split(",").map((x) => x.trim()).filter(Boolean);
      const payload = {
        title,
        slug: $("#postEditSlug").value.trim(),
        date: $("#postEditDate").value.trim(),
        excerpt: $("#postEditExcerpt").value.trim(),
        tags,
        status: $("#postEditStatus").value,
        content,
      };
      try {
        if (editingSlug) {
          await api("/api/go/admin/posts/" + encodeURIComponent(editingSlug), { method: "PATCH", body: JSON.stringify(payload) });
          toast("文章已保存：" + editingSlug);
        } else {
          const created = await api("/api/go/admin/posts", { method: "POST", body: JSON.stringify(payload) });
          toast("已发布：" + (created && created.post ? created.post.slug : title));
        }
        form.hidden = true;
        editingSlug = "";
        await loadPostsPanel();
      } catch (err) {
        toast("保存失败：" + err.message);
      }
    });
    const cancel = $("#postEditCancel");
    if (cancel) cancel.addEventListener("click", () => { $("#postEditForm").hidden = true; editingSlug = ""; });
  }

  let editingSong = "";

  function fillMusicForm(s) {
    editingSong = s ? String(s.id) : "";
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ""; };
    set("musicTitle", s ? s.title : "");
    set("musicArtist", s ? s.artist : "");
    set("musicSrc", s ? s.src : "");
    set("musicCover", s ? s.cover : "");
    set("musicLyrics", s ? s.lyrics : "");
    const add = $("#musicAdd");
    if (add) add.textContent = s ? "保存修改" : "添加到音乐盒";
    if (s) { const t = $("#musicTitle"); if (t) t.focus(); }
  }

  async function loadMusicPanel() {
    const body = $("#adminMusicRows");
    if (!body) return;
    let songs = [];
    try { songs = (await api("/api/go/site/music")).songs || []; }
    catch (err) { body.innerHTML = '<tr><td colspan="5" class="mini">读取失败：' + esc(err.message) + '</td></tr>'; return; }
    setText("#adminMusicHead", "TRACKS / " + songs.length);
    setText("[data-nav-music]", String(songs.length));
    const fmt = (s) => {
      const v = Number(s) || 0;
      return Math.floor(v / 60) + ":" + String(Math.floor(v % 60)).padStart(2, "0");
    };
    body.innerHTML = songs.map((s, i) => '<tr><td class="mono">' + String(i + 1).padStart(2, "0") + '</td><td><b>' + esc(s.title || "—") + '</b><br><span class="mini">' + esc(s.src || "") + '</span></td><td class="mini">' + esc(s.artist || "—") + '</td><td class="mono">' + fmt(s.duration) + '</td><td><button class="mini-btn" data-edit-song="' + esc(s.id) + '">编辑</button> <button class="mini-btn danger" data-del-song="' + esc(s.id) + '">删除</button></td></tr>').join("") || '<tr><td colspan="5" class="mini">音乐盒还是空的。</td></tr>';
    $$("[data-edit-song]").forEach((btn) => btn.addEventListener("click", () => {
      const item = songs.find((s) => String(s.id) === String(btn.dataset.editSong));
      if (item) fillMusicForm(item);
    }));
    $$("[data-del-song]").forEach((btn) => btn.addEventListener("click", async () => {
      if (!confirm("从音乐盒里删除这首？")) return;
      try {
        await api("/api/go/admin/music/" + encodeURIComponent(btn.dataset.delSong), { method: "DELETE" });
        toast("已从音乐盒移除");
        if (editingSong === btn.dataset.delSong) fillMusicForm(null);
        await loadMusicPanel();
      } catch (err) { toast("删除失败：" + err.message); }
    }));
  }

  function bindMusicForm() {
    const btn = $("#musicAdd");
    if (!btn) return;
    btn.addEventListener("click", async () => {
      const title = ($("#musicTitle").value || "").trim();
      const src = ($("#musicSrc").value || "").trim();
      if (!title || !src) { toast("标题和音频地址都要填"); return; }
      const payload = {
        title,
        artist: ($("#musicArtist").value || "").trim(),
        album: "",
        src,
        cover: ($("#musicCover").value || "").trim(),
        lyrics: ($("#musicLyrics").value || "").trim(),
      };
      btn.disabled = true;
      try {
        if (editingSong) {
          await api("/api/go/admin/music/" + encodeURIComponent(editingSong), { method: "PATCH", body: JSON.stringify(payload) });
          toast("已保存：" + title);
        } else {
          await api("/api/go/admin/music", { method: "POST", body: JSON.stringify({ ...payload, duration: 0 }) });
          toast("已加入音乐盒：" + title);
        }
        fillMusicForm(null);
        await loadMusicPanel();
      } catch (err) { toast("保存失败：" + err.message); }
      finally { btn.disabled = false; }
    });
  }

  let editingFriend = "";

  function friendFormValues() {
    return {
      name: ($("#friendName") || {}).value || "",
      url: ($("#friendUrl") || {}).value || "",
      desc: ($("#friendDesc") || {}).value || "",
      logo: ($("#friendLogo") || {}).value || "",
      since: ($("#friendSince") || {}).value || "",
    };
  }

  function fillFriendForm(f) {
    editingFriend = f ? f.url : "";
    const setVal = (sel, v) => { const el = $(sel); if (el) el.value = v || ""; };
    setVal("#friendName", f ? f.name : "");
    setVal("#friendUrl", f ? f.url : "");
    setVal("#friendDesc", f ? f.desc || "" : "");
    setVal("#friendLogo", f ? f.logo || "" : "");
    setVal("#friendSince", f ? f.since || "" : "");
    const save = $("#friendSave");
    const cancel = $("#friendCancel");
    if (save) save.textContent = f ? "保存修改" : "添加友链";
    if (cancel) cancel.hidden = !f;
    ($("#friendName") || {}).focus && $("#friendName").focus();
  }

  async function loadFriendsPanel() {
    const body = $("#adminFriendRows");
    if (!body) return;
    try {
      const res = await api("/api/go/admin/friends");
      const list = res.friends || [];
      setText("#adminFriendHead", "FRIENDS / " + list.length);
      body.innerHTML = list.map((f) => '<tr><td><b>' + esc(f.name) + '</b></td><td class="mini">' + esc(f.url) + '</td><td class="mini">' + esc(f.desc || "") + '</td><td><button class="mini-btn" data-edit-friend="' + esc(f.url) + '">编辑</button> <button class="mini-btn danger" data-del-friend="' + esc(f.url) + '">删除</button></td></tr>').join("") || '<tr><td colspan="4" class="mini">还没有友链。</td></tr>';
      $$("[data-edit-friend]").forEach((btn) => btn.addEventListener("click", () => {
        const item = list.find((f) => f.url === btn.dataset.editFriend);
        if (item) fillFriendForm(item);
      }));
      $$("[data-del-friend]").forEach((btn) => btn.addEventListener("click", async () => {
        if (!confirm("从友链里删除 " + btn.dataset.delFriend + " ？")) return;
        try {
          await api("/api/go/admin/friends?url=" + encodeURIComponent(btn.dataset.delFriend), { method: "DELETE" });
          toast("已删除友链");
          if (editingFriend === btn.dataset.delFriend) fillFriendForm(null);
          await loadFriendsPanel();
        } catch (err) { toast("删除失败：" + err.message); }
      }));
      const save = $("#friendSave");
      if (save && !save.dataset.bound) {
        save.dataset.bound = "1";
        save.addEventListener("click", async () => {
          const form = friendFormValues();
          if (!form.name.trim() || !/^https?:\/\//i.test(form.url.trim())) {
            toast("名称必填，地址要以 http(s):// 开头");
            return;
          }
          save.disabled = true;
          try {
            if (editingFriend) {
              await api("/api/go/admin/friends?url=" + encodeURIComponent(editingFriend), { method: "PATCH", body: JSON.stringify(form) });
              toast("已保存修改");
            } else {
              await api("/api/go/admin/friends", { method: "POST", body: JSON.stringify(form) });
              toast("已添加友链");
            }
            fillFriendForm(null);
            await loadFriendsPanel();
          } catch (err) {
            toast("保存失败：" + err.message);
          } finally {
            save.disabled = false;
          }
        });
        const cancel = $("#friendCancel");
        if (cancel) cancel.addEventListener("click", () => fillFriendForm(null));
      }
    } catch (err) {
      body.innerHTML = '<tr><td colspan="4" class="mini">读取失败：' + esc(err.message) + '</td></tr>';
    }
  }

  let editingPhoto = "";

  function fillPhotoForm(p, cats) {
    editingPhoto = p ? String(p.id) : "";
    const sel = $("#photoCategory");
    if (sel) {
      sel.innerHTML = (cats || []).map((c) => '<option value="' + esc(c.slug || c.id) + '">' + esc(c.name) + "</option>").join("");
      if (p && p.category) sel.value = p.category;
    }
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ""; };
    set("photoLabel", p ? p.label : "");
    set("photoTitle", p ? p.title : "");
    set("photoDesc", p ? (p.note ?? p.desc) : "");
    set("photoDate", p ? p.date : "");
    set("photoSrc", p ? p.src : "");
    const save = $("#photoSave");
    const cancel = $("#photoCancel");
    if (save) save.textContent = p ? "保存修改" : "添加照片";
    if (cancel) cancel.hidden = !p;
    const first = $("#photoTitle");
    if (p && first) first.focus();
  }

  async function loadCollectionsPanel() {
    const body = $("#adminPhotoRows");
    if (!body) return;
    try {
      const doc = await api("/api/go/collections");
      const cats = doc.categories || [];
      const photos = cats.flatMap((c) => (c.photos || []).map((p) => ({ ...p, categoryName: c.name, category: p.category || c.slug || c.id })));
      setText("#adminCollectionHead", "FRAGMENTS / " + photos.length);
      $("#adminCatRow").innerHTML = cats.map((c) => '<span class="badge">' + esc(c.name) + " · " + (c.photos || []).length + "</span>").join(" ");
      body.innerHTML = photos.map((p) => '<tr><td class="mono">' + esc(p.label || "") + '</td><td><b>' + esc(p.title || "") + '</b><br><span class="mini">' + esc(p.src || "") + '</span></td><td>' + esc(p.categoryName) + '</td><td class="mono">' + esc(p.date || "") + '</td><td><button class="mini-btn" data-edit-photo="' + esc(p.id) + '">编辑</button> <button class="mini-btn danger" data-del-photo="' + esc(p.id) + '">删除</button></td></tr>').join("") || '<tr><td colspan="5" class="mini">还没有照片。</td></tr>';      $$("[data-edit-photo]").forEach((btn) => btn.addEventListener("click", () => {
        const item = photos.find((p) => String(p.id) === String(btn.dataset.editPhoto));
        if (item) fillPhotoForm(item, cats);
      }));
      $$("[data-del-photo]").forEach((btn) => btn.addEventListener("click", async () => {
        if (!confirm("删除这张收藏？")) return;
        try {
          await api("/api/go/collections/photos/" + encodeURIComponent(btn.dataset.delPhoto), { method: "DELETE" });
          toast("已删除");
          await loadCollectionsPanel();
        } catch (err) { toast("删除失败：" + err.message); }
      }));
      const save = $("#photoSave");
      const selCat = $("#photoCategory");
      if (selCat && !selCat.options.length) fillPhotoForm(null, cats);
      if (save && !save.dataset.bound) {
        save.dataset.bound = "1";
        save.addEventListener("click", async () => {
          const title = ($("#photoTitle")?.value || "").trim();
          const src = ($("#photoSrc")?.value || "").trim();
          const category = ($("#photoCategory")?.value || "").trim();
          if (!title || !src || !category) { toast("分类、标题、图片地址都要填"); return; }
          const payload = {
            category,
            label: ($("#photoLabel")?.value || "").trim(),
            title,
            note: ($("#photoDesc")?.value || "").trim(),
            date: ($("#photoDate")?.value || "").trim(),
            src,
          };
          save.disabled = true;
          try {
            if (editingPhoto) {
              await api("/api/go/collections/photos/" + encodeURIComponent(editingPhoto), { method: "PATCH", body: JSON.stringify(payload) });
              toast("已保存修改");
            } else {
              await api("/api/go/collections/photos", { method: "POST", body: JSON.stringify(payload) });
              toast("已添加照片");
            }
            fillPhotoForm(null, cats);
            await loadCollectionsPanel();
          } catch (err) {
            toast("保存失败：" + err.message);
          } finally {
            save.disabled = false;
          }
        });
        const cancel = $("#photoCancel");
        if (cancel) cancel.addEventListener("click", () => fillPhotoForm(null, []));
      }
    } catch (err) {
      body.innerHTML = '<tr><td colspan="5" class="mini">读取失败：' + esc(err.message) + '</td></tr>';
    }
  }

  async function loadSettingsPanel() {
    const form = $("#settingsForm");
    if (!form) return;
    try {
      const s = await api("/api/go/site/settings");
      $("#setTitle").value = s.title || "";
      $("#setDescription").value = s.description || "";
      $("#setICP").value = s.icp || "";
      $("#setFooter").value = s.footer || "";
      if (s.title) document.title = "管理后台 — " + s.title;
    } catch (err) {
      setText("#settingsNote", "读取失败：" + err.message);
    }
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const saved = await api("/api/go/site/settings", {
          method: "PUT",
          body: JSON.stringify({
            title: $("#setTitle").value.trim(),
            description: $("#setDescription").value.trim(),
            icp: $("#setICP").value.trim(),
            footer: $("#setFooter").value.trim(),
          }),
        });
        setText("#settingsNote", "已保存 · " + new Date().toLocaleTimeString("zh-CN", { hour12: false }));
        document.title = "管理后台 — " + (saved.title || "DaZiDian's Blog");
        toast("站点设置已保存");
      } catch (err) {
        toast("保存失败：" + err.message);
      }
    });
  }

  async function loadUsersPanel() {
    const body = $("#adminUserRows");
    if (!body) return;
    try {
      const res = await api("/api/go/admin/users");
      const users = res.users || [];
      setText("[data-user-head]", "USERS / " + users.length);
      body.innerHTML = users.map((u) => {
        const role = u.role === "owner" ? "站长" : "注册用户";
        const verified = u.verified
          ? '<span class="badge ok">已验证</span>'
          : '<span class="badge">未验证</span>';
        const twofa = u.totp_enabled ? "开" : "关";
        const roleBtn = '<button class="mini-btn" data-role-email="' + esc(u.email) + '" data-role-next="' + (u.role === "owner" ? "user" : "owner") + '">' + (u.role === "owner" ? "降为用户" : "设为站长") + "</button>";
        const resendBtn = u.verified ? "" : ' <button class="mini-btn" data-resend="' + esc(u.email) + '">重发验证</button>';
        const delBtn = ' <button class="mini-btn danger" data-del-user="' + esc(u.email) + '">删除</button>';
        const action = roleBtn + resendBtn + delBtn;
        const created = String(u.created_at || "").slice(0, 10);
        return "<tr><td>" + esc(u.email) + "</td><td>" + role + "</td><td>" + verified + "</td><td>" + twofa + "</td><td>" + created + "</td><td>" + action + "</td></tr>";
      }).join("");
      $$("[data-role-email]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const next = btn.dataset.roleNext;
          const label = next === "owner" ? "站长" : "注册用户";
          if (!confirm("把 " + btn.dataset.roleEmail + " 改为「" + label + "」？")) return;
          btn.disabled = true;
          try {
            await api("/api/go/admin/users?email=" + encodeURIComponent(btn.dataset.roleEmail), { method: "PATCH", body: JSON.stringify({ role: next }) });
            toast("角色已更新");
            await loadUsersPanel();
          } catch (err) {
            toast("修改失败：" + err.message);
            btn.disabled = false;
          }
        });
      });
      $$("[data-del-user]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (!confirm("删除用户 " + btn.dataset.delUser + "？其 OAuth 绑定与待验证记录会一并删除。")) return;
          btn.disabled = true;
          try {
            await api("/api/go/admin/users?email=" + encodeURIComponent(btn.dataset.delUser), { method: "DELETE" });
            toast("已删除用户");
            await loadUsersPanel();
          } catch (err) {
            toast("删除失败：" + err.message);
            btn.disabled = false;
          }
        });
      });
      $$("[data-resend]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            await api("/api/go/auth/email/resend", { method: "POST", body: JSON.stringify({ email: btn.dataset.resend }) });
            toast("验证邮件已重新发送 → " + btn.dataset.resend);
          } catch (err) {
            toast("发送失败：" + err.message);
          } finally {
            btn.disabled = false;
          }
        });
      });
    } catch (err) {
      body.innerHTML = '<tr><td colspan="6" class="mini">读取失败：' + esc(err.message) + '</td></tr>';
    }
  }

  async function loadMetaPanel() {
    try {
      const meta = await api("/api/go/site/meta");
      const smtp = meta.smtp || {};
      const mail = $("#mailStatus");
      if (mail) {
        mail.innerHTML = [
          ["状态", smtp.configured ? '<span class="badge ok">已配置</span>' : '<span class="badge">未配置</span>'],
          ["服务器", esc((smtp.host || "-") + ":" + (smtp.port || "-"))],
          ["发件账号", esc(smtp.user || "-")],
          ["显示名称", esc(smtp.name || "-")],
          ["发件地址", esc(smtp.from || "-")],
        ].map(([k, v]) => '<div class="row"><span class="mini">' + k + '</span><b>' + v + '</b></div>').join("");
      }
      const box = $("#adminMeta");
      if (box) {
        const paths = meta.paths || {};
        box.innerHTML = [
          ["运行模式", meta.mode === "postgres" ? "Postgres" : "JSON 文件"],
          ["版本", meta.version || "-"],
          ["内容文件", esc(paths.content || "-")],
          ["用户文件", esc(paths.users || "-")],
          ["收藏文件", esc(paths.collections || "-")],
          ["站点数据目录", esc(paths.site || "-")],
          ["前端地址", esc(meta.frontend || "-")],
          ["API 基址", esc(meta.api_base || "-")],
        ].map(([k, v]) => '<div class="row"><span class="mini">' + k + '</span><b>' + v + '</b></div>').join("");
      }
    } catch (err) {
      const box = $("#adminMeta");
      if (box) box.innerHTML = '<div class="row"><span class="mini">读取失败</span><b>' + esc(err.message) + '</b></div>';
    }
  }

  async function loadAdminMessages() {
    const body = $("#adminMsgRows");
    if (!body) return;
    try {
      const data = await api("/api/go/site/messages");
      const rows = (data.messages || []).slice().sort((a, b) => (a.status === "pending" ? 0 : 1) - (b.status === "pending" ? 0 : 1) || String(b.date).localeCompare(String(a.date)));
      setText("[data-message-total]", `共 ${rows.length} 条 / ${rows.filter((m) => m.status === "pending").length} 条待处理`);
      setText("[data-message-head]", `MESSAGES / ${rows.length}`);
      if (!rows.length) {
        body.innerHTML = '<tr><td colspan="5" class="mini">还没有收到留言。</td></tr>';
        return;
      }
      body.innerHTML = rows.slice(0, 8).map((m) => `
        <tr data-id="${esc(m.id)}">
          <td><b>${esc(m.nickname || "游客")}</b><br><span class="mini">${esc(m.location || m.ip || "dz1d.vip")}</span></td>
          <td>${esc(m.content).slice(0, 52)}</td>
          <td class="mini">${esc(mmdd(m.date))}</td>
          <td>${statusBadge(m.status)}</td>
          <td style="white-space:nowrap">
            ${m.status === "pending" ? '<button class="mini-btn" data-approve>通过</button>' : '<button class="mini-btn" data-hide>撤下</button>'}
            <button class="mini-btn" data-reply data-reply-text="${esc(m.reply || "")}">回复</button>
            <button class="mini-btn danger" data-del>删除</button>
          </td>
        </tr>`).join("");
      body.onclick = async (event) => {
        const btn = event.target.closest("button");
        if (!btn) return;
        const tr = btn.closest("tr");
        const id = tr?.dataset.id;
        if (!id) return;
        btn.disabled = true;
        try {
          if (btn.hasAttribute("data-del")) await api("/api/go/site/messages/" + encodeURIComponent(id), { method: "DELETE" });
          else if (btn.hasAttribute("data-approve")) await api("/api/go/site/messages/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify({ status: "approved" }) });
          else if (btn.hasAttribute("data-hide")) await api("/api/go/site/messages/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify({ status: "pending" }) });
          else if (btn.hasAttribute("data-reply")) {
            const next = window.prompt("回复内容（留空则清除回复）", btn.dataset.replyText || "");
            if (next === null) { btn.disabled = false; return; }
            await api("/api/go/site/messages/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify({ reply: next.slice(0, 500) }) });
          }
          toast("已更新");
          await loadAdminMessages();
        } catch (err) {
          toast("操作失败：" + err.message);
          btn.disabled = false;
        }
      };
    } catch (err) {
      body.innerHTML = '<tr><td colspan="5" class="mini">读取留言失败：' + esc(err.message) + "</td></tr>";
    }
  }

  async function loadAdminApplications() {
    const body = $("#adminAppRows");
    if (!body) return;
    try {
      const data = await api("/api/go/site/applications");
      const rows = data.applications || [];
      setText("[data-app-head]", `APPLICATIONS / ${rows.filter((a) => a.status === "pending").length}`);
      if (!rows.length) {
        body.innerHTML = '<tr><td colspan="4" class="mini">暂时没有友链申请。</td></tr>';
        return;
      }
      body.innerHTML = rows.slice(0, 8).map((a) => `
        <tr data-id="${esc(a.id)}">
          <td><b>${esc(a.name)}</b><br><span class="mini">${esc(a.url)}</span></td>
          <td class="mini">${esc(mmdd(a.date))}</td>
          <td>${statusBadge(a.status)}</td>
          <td style="white-space:nowrap">
            ${a.status === "pending" ? '<button class="mini-btn" data-approve>通过</button><button class="mini-btn danger" data-reject>拒绝</button>' : '<span class="mini">已处理</span>'}
          </td>
        </tr>`).join("");
      body.onclick = async (event) => {
        const btn = event.target.closest("button");
        if (!btn) return;
        const id = btn.closest("tr")?.dataset.id;
        const action = btn.hasAttribute("data-approve") ? "approve" : btn.hasAttribute("data-reject") ? "reject" : "";
        if (!id || !action) return;
        btn.disabled = true;
        try {
          await api("/api/go/site/applications/" + encodeURIComponent(id) + "/" + action, { method: "POST" });
          toast(action === "approve" ? "已通过并加入友链" : "已拒绝");
          await loadAdminApplications();
        } catch (err) {
          toast("操作失败：" + err.message);
          btn.disabled = false;
        }
      };
    } catch (err) {
      body.innerHTML = '<tr><td colspan="4" class="mini">读取申请失败：' + esc(err.message) + "</td></tr>";
    }
  }

  /* ---------------- member dashboard ---------------- */

  async function initMember() {
    const auth = readAuth();
    if (!auth) {
      gate("请先回到站点登录，再打开你的个人空间。");
      return;
    }
    setText("[data-member-name]", auth.name || String(auth.email || "").split("@")[0]);
    setText("[data-member-email]", auth.email || "");
    setText("[data-member-role]", auth.role === "owner" ? "OWNER / 站长" : "MEMBER / 成员");
    setText("[data-verify-state]", auth.verified ? "已验证" : "未验证");

    try {
      const me = await api("/api/go/auth/me");
      const joined = String(me.created_at || "").slice(0, 10).replace(/-/g, ".");
      if (joined) setText("[data-joined]", "JOINED " + joined);
      if (me.name) setText("[data-member-name]", me.name);
      setText("[data-verify-state]", me.verified ? "已验证" : "未验证");
    } catch {}

    try {
      const mine = await api("/api/go/site/messages/mine");
      const rows = mine.messages || [];
      setText("[data-my-messages]", String(rows.length));
      setText("[data-my-messages-head]", `MY MESSAGES / ${rows.length}`);
      setText("[data-nav-my-messages]", String(rows.length));
      setText("[data-profile-messages]", String(rows.length));
      const list = $("#myMsgList");
      if (list) {
        list.innerHTML = rows.length
          ? rows.map((m) => `<li><b>${esc(m.nickname || "游客")}</b> <time>${esc(mmdd(m.date))}</time><p>${esc(m.content)}</p>${statusBadge(m.status)}</li>`).join("")
          : '<li class="mini">你还没有发过留言。</li>';
      }
    } catch (err) {
      toast("读取留言失败：" + err.message);
    }

    try {
      const status = await api("/api/go/auth/2fa/status");
      setText("[data-2fa-state]", status.enabled ? "已开启" : "未开启");
      const el = $("#security2fa");
      if (el) el.classList.toggle("warn", !status.enabled);
    } catch {
      setText("[data-2fa-state]", "未知");
    }

    try {
      const [likesRes, cols, postsRes] = await Promise.all([
        api("/api/go/site/likes/mine"),
        api("/api/go/collections").catch(() => ({ categories: [] })),
        api("/api/posts").catch(() => ({ posts: [] })),
      ]);
      const likes = likesRes.likes || [];
      const photoIndex = new Map();
      (cols.categories || []).forEach((c) => (c.photos || []).forEach((ph) => photoIndex.set(ph.id, { ...ph, cat: c.name })));
      const postIndex = new Map();
      ((postsRes && postsRes.posts) || []).forEach((po) => postIndex.set(po.slug, po));
      const photoLikes = likes.filter((l) => l.kind === "photo").map((l) => photoIndex.get(l.target)).filter(Boolean);
      const postLikes = likes.filter((l) => l.kind === "post").map((l) => postIndex.get(l.target)).filter(Boolean);
      setText("[data-liked-count]", String(likes.length));
      setText("[data-liked-note]", photoLikes.length + " 张照片 · " + postLikes.length + " 篇文章");
      setText("[data-profile-likes]", String(likes.length));
      setText("[data-nav-likes]", String(likes.length));
      const grid = $("#recentLikes");
      if (grid) {
        const items = [
          ...photoLikes.slice(0, 2).map((ph) => ({ t: ph.title || "未命名", s: (ph.cat || "") + " / " + (ph.date || ""), href: "/#/collections" })),
          ...postLikes.slice(0, 1).map((po) => ({ t: po.title || po.slug, s: "文章 / " + (po.date || ""), href: "/#/blog/" + encodeURIComponent(po.slug) })),
        ];
        grid.innerHTML = items.length
          ? items.map((i) => '<a class="collect" href="' + i.href + '"><b>' + esc(i.t) + '</b><span>' + esc(i.s) + '</span></a>').join("")
          : '<div class="collect"><b>还没有点赞</b><span>在收藏集或文章里点红心</span></div>';
      }
    } catch (err) {
      toast("读取点赞失败：" + err.message);
    }

    try {
      const res = await api("/api/go/site/applications/mine");
      const apps = res.applications || [];
      setText("[data-my-apps]", String(apps.length));
      setText("[data-profile-apps]", String(apps.length));
      setText("[data-nav-apps]", String(apps.length));
      const box = $("#myApplications");
      if (box) {
        box.innerHTML = apps.length
          ? apps.map((a) => {
              const cls = a.status === "approved" ? "ok" : a.status === "rejected" ? "bad" : "";
              const label = a.status === "approved" ? "已通过" : a.status === "rejected" ? "未通过" : "审核中";
              return '<div class="friend-mini"><div><b>' + esc(a.name) + '</b><small>' + esc((a.url || "").replace(/^https?:\/\//, "")) + '</small></div><span class="badge ' + cls + '">' + label + '</span></div>';
            }).join("")
          : '<p class="mini">你还没有提交过友链申请。</p>';
      }
    } catch (err) {
      toast("读取申请失败：" + err.message);
    }

    initAccountPanels(auth);
    setText("[data-account-id]", auth.email ? String(auth.email).length : "--");
  }

  async function initAccountPanels(auth) {
    const el = (id) => document.getElementById(id);
    setText("[data-account-email]", auth.email || "");
    if (el("resendVerify") && auth.verified) el("resendVerify").hidden = true;
    if (el("profileName")) el("profileName").value = auth.name || "";

    const showTwofa = (enabled) => {
      setText("[data-2fa-state]", enabled ? "已开启" : "未开启");
      const row = $("#security2fa");
      if (row) row.classList.toggle("warn", !enabled);
      if (el("twofaOpen")) el("twofaOpen").textContent = enabled ? "管理" : "设置";
      if (el("twofaActive")) el("twofaActive").hidden = !enabled;
      if (el("twofaSetup")) el("twofaSetup").hidden = true;
    };

    try {
      const st = await api("/api/go/auth/2fa/status");
      showTwofa(!!st.enabled);
      setText("[data-login-methods]", "邮箱 + 密码");
    } catch {
      setText("[data-2fa-state]", "未知");
    }

    el("twofaOpen")?.addEventListener("click", async () => {
      const panel = el("twofaPanel");
      if (!panel) return;
      panel.hidden = !panel.hidden;
      if (panel.hidden) return;
      const st = await api("/api/go/auth/2fa/status").catch(() => ({ enabled: false }));
      if (st.enabled) { showTwofa(true); return; }
      try {
        const setup = await api("/api/go/auth/2fa/setup", { method: "POST", body: "{}" });
        el("twofaActive").hidden = true;
        el("twofaSetup").hidden = false;
        el("twofaSetup").dataset.secret = setup.secret;
        el("twofaSecret").textContent = String(setup.secret).replace(/(.{4})/g, "$1 ").trim();
        el("twofaCode").value = "";
      } catch (err) {
        toast(err.message || "无法生成密钥");
      }
    });

    el("twofaCancel")?.addEventListener("click", () => {
      if (el("twofaPanel")) el("twofaPanel").hidden = true;
    });

    el("twofaEnable")?.addEventListener("click", async () => {
      const code = (el("twofaCode").value || "").trim();
      if (!/^\d{6}$/.test(code)) { toast("请输入 6 位动态码"); return; }
      try {
        const out = await api("/api/go/auth/2fa/enable", { method: "POST", body: JSON.stringify({ code }) });
        showTwofa(true);
        const box = el("twofaRecovery");
        const list = el("twofaRecoveryList");
        if (box && list) {
          box.hidden = false;
          list.textContent = (out.recovery_codes || []).join("\n");
        }
        toast("两步验证已开启，请保存恢复码");
      } catch (err) {
        toast(err.message || "验证失败");
      }
    });

    el("twofaDisable")?.addEventListener("click", async () => {
      const code = (el("twofaDisableCode").value || "").trim();
      if (!code) { toast("请输入动态码或恢复码"); return; }
      try {
        await api("/api/go/auth/2fa/disable", { method: "POST", body: JSON.stringify({ code }) });
        showTwofa(false);
        if (el("twofaRecovery")) el("twofaRecovery").hidden = true;
        if (el("twofaPanel")) el("twofaPanel").hidden = true;
        toast("两步验证已关闭");
      } catch (err) {
        toast(err.message || "关闭失败");
      }
    });

    el("resendVerify")?.addEventListener("click", async () => {
      try {
        await api("/api/go/auth/email/resend", { method: "POST", body: JSON.stringify({ email: auth.email }) });
        toast("验证邮件已重新发送 → " + auth.email);
      } catch (err) {
        toast(err.message || "发送失败");
      }
    });

    el("passwordForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const cur = el("pwCurrent").value;
      const next = el("pwNext").value;
      const again = el("pwConfirm").value;
      if (next.length < 8) { toast("新密码至少 8 位"); return; }
      if (next !== again) { toast("两次输入的新密码不一致"); return; }
      try {
        await api("/api/go/auth/password", { method: "POST", body: JSON.stringify({ current: cur, next }) });
        el("passwordForm").reset();
        toast("密码已更新");
      } catch (err) {
        toast(err.message || "修改失败");
      }
    });

    el("profileForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = (el("profileName").value || "").trim();
      if (!name) { toast("昵称不能为空"); return; }
      try {
        const out = await api("/api/go/auth/profile", { method: "PATCH", body: JSON.stringify({ name }) });
        const rec = readAuth() || {};
        rec.name = out.name || name;
        localStorage.setItem("v2_auth", JSON.stringify(rec));
        setText("[data-member-name]", rec.name);
        toast("名称已保存");
      } catch (err) {
        toast(err.message || "保存失败");
      }
    });

    el("emailForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = (el("emailNext").value || "").trim();
      const password = el("emailPassword").value;
      try {
        const out = await api("/api/go/auth/email/change", { method: "POST", body: JSON.stringify({ email, password }) });
        el("emailForm").reset();
        toast(out.sent ? "确认邮件已发送到 " + out.to : "已记录，但 SMTP 未配置，邮件没有发出");
      } catch (err) {
        toast(err.message || "发送失败");
      }
    });

    const renderMine = async () => {
      const box = $("#myFriends");
      if (!box) return;
      try {
        const res = await api("/api/go/site/friends");
        const mine = (res.friends || []).filter((f) => f.mine);
        if (!mine.length) {
          box.innerHTML = '<p class="mini">还没有认领的友链。用申请邮箱认领后会出现在这里。</p>';
          return;
        }
        box.innerHTML = mine.map((f) =>
          '<div class="friend-mini" data-friend="' + esc(f.id) + '"><div><b>' + esc(f.name) + '</b><small>' + esc((f.url || "").replace(/^https?:\/\//, "")) + '</small></div>' +
          '<button class="mini-btn" data-edit-friend="' + esc(f.id) + '">编辑</button></div>'
        ).join("");
        $$("[data-edit-friend]").forEach((btn) => btn.addEventListener("click", () => editMine(btn.dataset.editFriend, mine)));
      } catch (err) {
        box.innerHTML = '<p class="mini">读取失败：' + esc(err.message) + '</p>';
      }
    };

    const editMine = (id, list) => {
      const f = list.find((x) => x.id === id);
      if (!f) return;
      const box = $('[data-friend="' + id + '"]');
      if (!box || box.querySelector("form")) return;
      const form = document.createElement("form");
      form.style.cssText = "display:grid;gap:6px;margin-top:8px;width:100%";
      form.innerHTML =
        '<input class="mini-input" name="name" value="' + esc(f.name || "") + '" placeholder="名称">' +
        '<input class="mini-input" name="url" value="' + esc(f.url || "") + '" placeholder="https://…">' +
        '<input class="mini-input" name="desc" value="' + esc(f.desc || "") + '" placeholder="一句话签名">' +
        '<input class="mini-input" name="logo" value="' + esc(f.logo || "") + '" placeholder="LOGO 图片地址（可空）">' +
        '<div style="display:flex;gap:8px"><button class="mini-btn" type="submit">保存</button><button class="mini-btn" type="button" data-cancel>取消</button></div>';
      box.appendChild(form);
      form.querySelector("[data-cancel]").addEventListener("click", () => form.remove());
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(form).entries());
        try {
          await api("/api/go/site/friends/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(data) });
          toast("友链资料已更新");
          renderMine();
        } catch (err) {
          toast(err.message || "保存失败");
        }
      });
    };

    el("claimBtn")?.addEventListener("click", async () => {
      const email = (el("claimEmail").value || "").trim();
      const url = (el("claimUrl").value || "").trim();
      if (!email || !url) { toast("请填写申请邮箱和站点地址"); return; }
      try {
        const out = await api("/api/go/site/friends/claim", { method: "POST", body: JSON.stringify({ email, url }) });
        toast(out.sent ? "认领邮件已发送到 " + out.to : "无法发信，请检查 SMTP 配置");
      } catch (err) {
        toast(err.message || "认领失败");
      }
    });

    if (el("claimEmail")) el("claimEmail").value = auth.email || "";
    renderMine();
  }

  const page = document.body.getAttribute("data-console");
  $$("[data-toast]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); toast(a.dataset.toast || "还在施工中"); }));
  $$("[data-scroll-to]").forEach((a) => a.addEventListener("click", (e) => { const t = document.querySelector(a.dataset.scrollTo); if (!t) return; e.preventDefault(); t.scrollIntoView({ behavior: "smooth", block: "start" }); }));

  $$("[data-open-lab]").forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    const token = (readAuth() || {}).token;
    if (!token) { toast("请先登录"); return; }
    document.cookie = "v2_lab_token=" + encodeURIComponent(token) + "; path=/; SameSite=Lax";
    const host = location.hostname || "localhost";
    window.open("http://" + host + ":8790/", "_blank", "noopener");
  }));

  const boot = () => {
    if (page === "admin") initAdmin();
    else if (page === "member") initMember();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();













