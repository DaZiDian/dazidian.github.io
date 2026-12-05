// 收藏集 (collections): data-driven gallery with owner-only category CRUD.
// Renders from the bundled JSON immediately (static parity with the mock), then
// refreshes from the Go service at /api/go/collections when it is reachable.
//
// Photo metadata intentionally keeps only province + city. The import script
// resolves GPS coordinates to a city and never stores the raw latitude/longitude.

import fallback from "./collections.json";
import { fetchLikeState, toggleLike } from "./site";

export type PhotoMeta = {
  aperture?: string;
  shutter?: string;
  iso?: string;
  focal?: string;
  camera?: string;
  lens?: string;
  location?: string;
  takenAt?: string;
};

export type Photo = {
  id: string;
  src?: string;
  pattern?: string;
  title: string;
  date: string;
  category: string;
  label?: string;
  note?: string;
  meta: PhotoMeta;
};

export type Category = { id: string; name: string; en: string; photos: Photo[] };
type Doc = { categories: Category[] };

type Hooks = {
  $: (sel: string, root?: ParentNode) => any;
  $$: (sel: string, root?: ParentNode) => any[];
  toast: (text: string) => void;
  openModal: (id: string) => void;
  closeModals: () => void;
  getAuth: () => { role?: string; token?: string } | null;
};

const TILE_CLASSES = ["tile-a", "tile-b", "tile-c", "tile-d", "tile-e", "tile-f"];
const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

export function initGallery(h: Hooks) {
  const { $, $$, toast, openModal, closeModals, getAuth } = h;
  let likeCounts: Record<string, number> = {};
  let myLikes = new Set<string>();
  let likeLoaded = false;
  async function ensureLikeState() {
    if (likeLoaded) return;
    likeLoaded = true;
    try {
      const st = await fetchLikeState("photo");
      likeCounts = st.counts;
      myLikes = new Set(st.mine);
    } catch { /* offline: hearts stay at 0 */ }
  }
  function paintHeart(btn: Element | null, id: string) {
    if (!btn) return;
    const on = myLikes.has(id);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.classList.toggle("on", on);
    const n = btn.querySelector("[data-like-count]");
    if (n) n.textContent = String(likeCounts[id] || 0);
  }
  let doc: Doc = normalize(fallback as Doc);
  let active = "all";
  let viewerIndex = -1;

  function normalize(input: Doc): Doc {
    const cats = Array.isArray(input?.categories) ? input.categories : [];
    return {
      categories: cats.map((c) => ({
        id: String(c.id || ""),
        name: String(c.name || ""),
        en: String(c.en || ""),
        photos: (Array.isArray(c.photos) ? c.photos : []).map((p) => ({
          ...p,
          category: c.id,
          meta: p.meta || {},
        })),
      })),
    };
  }

  function allPhotos(): { photo: Photo; cat: Category }[] {
    const out: { photo: Photo; cat: Category }[] = [];
    for (const cat of doc.categories) for (const photo of cat.photos) out.push({ photo, cat });
    return out;
  }

  function visible(): { photo: Photo; cat: Category }[] {
    const list = allPhotos();
    return active === "all" ? list : list.filter((x) => x.cat.id === active);
  }

  function tile(item: { photo: Photo; cat: Category }, index: number) {
    const { photo, cat } = item;
    const cls = TILE_CLASSES[index % TILE_CLASSES.length];
    const label = photo.label || `${String(index + 1).padStart(2, "0")} / ${cat.en || cat.name}`;
    const media = photo.src
      ? `<img src="${esc(photo.src)}" alt="${esc(photo.title)}" loading="lazy" />`
      : `<div class="tile-pattern ${esc(photo.pattern || "p1")}"></div>`;
    return `<article class="tile ${cls}" data-photo="${esc(photo.id)}" tabindex="0" role="button" aria-label="${esc(photo.title)}">
<span class="tile-label">${esc(label)}</span>
${media}
<div><b>${esc(photo.title)}</b><small>${esc(cat.name)} / ${esc(photo.date)}</small></div>
</article>`;
  }

  function wrap(root: HTMLElement) { (window as any).__wrapSymbols?.(root); }

  function render() {
    const tabs = $("#collectionTabs");
    if (tabs) {
      const count = doc.categories.length;
      tabs.innerHTML =
        `<button class="filter ${active === "all" ? "on" : ""}" data-cat="all">全部</button>` +
        doc.categories.map((c) => `<button class="filter ${active === c.id ? "on" : ""}" data-cat="${esc(c.id)}">${esc(c.name)}</button>`).join("") +
        `<span class="filter-note mono">${count} CAT / ${allPhotos().length} FRAGMENTS</span>`;
    }
    const gallery = $("#collectionGallery");
    if (gallery) {
      const list = visible();
      gallery.innerHTML = list.length ? list.map(tile).join("") : `<p class="gallery-empty">这一类还没有照片。</p>`;
      wrap(gallery);
    }
    const catCount = $("[data-cat-count]");
    if (catCount) catCount.textContent = `${String(doc.categories.length).padStart(2, "0")} CATEGORIES`;
    const photoCount = $("[data-photo-count]");
    if (photoCount) photoCount.textContent = `${allPhotos().length} FRAGMENTS`;
    const admin = $("#collectionsAdmin");
    if (admin) admin.hidden = getAuth()?.role !== "owner";
  }

  async function refresh() {
    try {
      const response = await fetch("/api/go/collections", { headers: { accept: "application/json" } });
      if (!response.ok) return;
      doc = normalize((await response.json()) as Doc);
      render();
    } catch {
      /* static hosting: keep the bundled snapshot */
    }
  }

  function authHeaders(): Record<string, string> {
    const token = getAuth()?.token;
    return token ? { authorization: `Bearer ${token}` } : {};
  }

  async function api(path: string, init: RequestInit & { body?: string } = {}) {
    const response = await fetch(path, {
      ...init,
      headers: { "content-type": "application/json", ...authHeaders(), ...(init.headers || {}) },
    });
    if (!response.ok) {
      let message = "操作失败";
      try {
        const data = await response.json();
        message = data.message || data.error || message;
      } catch {
        /* ignore */
      }
      throw new Error(message);
    }
    return response.json().catch(() => ({}));
  }

  /* ---------- lightbox ---------- */

  function ensureViewer() {
    let modal = $("#modal-photo");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.className = "modal";
    modal.id = "modal-photo";
    modal.setAttribute("aria-hidden", "true");
    document.body.appendChild(modal);
    return modal;
  }

  function metaRows(photo: Photo, cat: Category) {
    const m = photo.meta || {};
    const rows = [
      ["相机", m.camera],
      ["镜头", m.lens],
      ["光圈", m.aperture],
      ["快门", m.shutter],
      ["ISO", m.iso],
      ["焦距", m.focal],
      ["拍摄时间", m.takenAt],
      ["拍摄地点", m.location],
    ].filter(([, v]) => v);
    return rows.map(([k, v]) => `<div><dt>${esc(k as string)}</dt><dd>${esc(v as string)}</dd></div>`).join("");
  }

  function openViewer(index: number) {
    const list = visible();
    if (!list.length) return;
    viewerIndex = (index + list.length) % list.length;
    const { photo, cat } = list[viewerIndex];
    const modal = ensureViewer();
    const media = photo.src
      ? `<img class="viewer-img" src="${esc(photo.src)}" alt="${esc(photo.title)}" />`
      : `<div class="viewer-img tile-pattern ${esc(photo.pattern || "p1")}"></div>`;
    const owner = getAuth()?.role === "owner";
    modal.innerHTML = `
<div class="modal-card viewer-card" role="dialog" aria-modal="true" aria-label="${esc(photo.title)}">
  <button class="modal-close" data-viewer-close aria-label="关闭">
    <svg class="icon"><use href="#i-close" /></svg>
  </button>
  <div class="viewer-media">${media}</div>
  <div class="viewer-body">
    <span class="mono viewer-kicker">${esc(photo.label || cat.en)} · ${esc(photo.date)}</span>
    <h3>${esc(photo.title)}</h3>
    ${photo.note ? `<p class="viewer-note">${esc(photo.note)}</p>` : ""}
    <dl class="viewer-meta">${metaRows(photo, cat)}</dl>
    ${owner ? `<form class="viewer-edit" data-viewer-form hidden>
      <label><span>标题</span><input name="title" maxlength="40" value="${esc(photo.title)}" /></label>
      <label><span>标签</span><input name="label" maxlength="24" value="${esc(photo.label || "")}" /></label>
      <label><span>类别</span><select name="category">${doc.categories
        .map((c) => `<option value="${esc(c.id)}" ${c.id === photo.category ? "selected" : ""}>${esc(c.name)}</option>`)
        .join("")}</select></label>
      <label><span>日期</span><input name="date" maxlength="16" value="${esc(photo.date)}" /></label>
      <label class="wide"><span>说明</span><textarea name="note" rows="3" maxlength="240">${esc(photo.note || "")}</textarea></label>
      <div class="viewer-edit-actions">
        <button class="btn primary" type="submit">保存修改</button>
        <button class="btn" type="button" data-viewer-cancel>取消</button>
      </div>
    </form>` : ""}
    <div class="viewer-actions">
      <button class="btn" data-viewer-prev>← 上一张</button>
      <button class="btn" data-viewer-next>下一张 →</button>
      <button class="btn like-btn" data-viewer-like aria-pressed="false" title="收藏这张"><svg class="icon"><use href="#i-heart"/></svg><span data-like-count>0</span></button>
      ${owner ? `<button class="btn" data-viewer-edit>编辑</button>` : ""}
      ${owner ? `<button class="btn danger" data-viewer-delete>删除这张</button>` : ""}
    </div>
  </div>
</div>`;
    wrap(modal);
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    $$("[data-viewer-close]", modal).forEach((b) => b.addEventListener("click", () => closeViewer()));
    $("[data-viewer-prev]", modal)?.addEventListener("click", () => openViewer(viewerIndex - 1));
    $("[data-viewer-next]", modal)?.addEventListener("click", () => openViewer(viewerIndex + 1));
    const likeBtn = $("[data-viewer-like]", modal);
    void ensureLikeState().then(() => paintHeart(likeBtn, photo.id));
    likeBtn?.addEventListener("click", async () => {
      if (!getAuth()) { toast("登录后才能收藏"); openModal("account"); return; }
      try {
        const out = await toggleLike("photo", photo.id);
        likeCounts[photo.id] = out.count;
        if (out.liked) myLikes.add(photo.id); else myLikes.delete(photo.id);
        paintHeart(likeBtn, photo.id);
        toast(out.liked ? "已加入我的收藏" : "已取消收藏");
      } catch (error: any) { toast(error.message || "操作失败"); }
    });
    $("[data-viewer-delete]", modal)?.addEventListener("click", async () => {
      if (!confirm(`删除「${photo.title}」？`)) return;
      try {
        await api(`/api/go/collections/photos/${encodeURIComponent(photo.id)}`, { method: "DELETE" });
        await refresh();
        closeViewer();
        toast("已删除");
      } catch (error: any) {
        toast(error.message || "删除失败");
      }
    });
    $("[data-viewer-edit]", modal)?.addEventListener("click", () => {
      const form = $("[data-viewer-form]", modal);
      if (form) form.hidden = !form.hidden;
    });
    $("[data-viewer-cancel]", modal)?.addEventListener("click", () => {
      const form = $("[data-viewer-form]", modal);
      if (form) form.hidden = true;
    });
    $("[data-viewer-form]", modal)?.addEventListener("submit", async (event: Event) => {
      event.preventDefault();
      const form = event.target as HTMLFormElement;
      const data = new FormData(form);
      const body = {
        title: String(data.get("title") || "").trim(),
        label: String(data.get("label") || "").trim(),
        category: String(data.get("category") || ""),
        date: String(data.get("date") || "").trim(),
        note: String(data.get("note") || "").trim(),
      };
      if (!body.title) {
        toast("标题不能为空");
        return;
      }
      try {
        await api(`/api/go/collections/photos/${encodeURIComponent(photo.id)}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        await refresh();
        toast("照片已更新");
        const idx = visible().findIndex((x) => x.photo.id === photo.id);
        if (idx >= 0) openViewer(idx);
        else closeViewer();
      } catch (error: any) {
        toast(error.message || "保存失败");
      }
    });
    modal.onclick = (event: MouseEvent) => {
      if (event.target === modal) closeViewer();
    };
  }

  function closeViewer() {
    const modal = $("#modal-photo");
    if (!modal) return;
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
  }

  /* ---------- owner management ---------- */

  function ensureManager() {
    let modal = $("#modal-collections");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.className = "modal";
    modal.id = "modal-collections";
    modal.setAttribute("aria-hidden", "true");
    document.body.appendChild(modal);
    return modal;
  }

  function renderManager() {
    const modal = ensureManager();
    modal.innerHTML = `
<div class="modal-card manage-card" role="dialog" aria-modal="true" aria-label="管理收藏集">
  <button class="modal-close" data-manage-close aria-label="关闭">
    <svg class="icon"><use href="#i-close" /></svg>
  </button>
  <div class="modal-brand"><span class="mono">COLLECTIONS / 类别管理</span><span class="badge-mini">OWNER</span></div>
  <div class="manage-list">
    ${doc.categories
      .map(
        (c) => `<div class="manage-row" data-cat-row="${esc(c.id)}">
      <input class="manage-name" value="${esc(c.name)}" aria-label="类别名称" maxlength="16" />
      <input class="manage-en" value="${esc(c.en)}" aria-label="类别英文" maxlength="16" />
      <span class="manage-count mono">${c.photos.length} 张</span>
      <button class="btn small" data-cat-save="${esc(c.id)}">保存</button>
      <button class="btn small danger" data-cat-del="${esc(c.id)}">删除</button>
    </div>`,
      )
      .join("")}
  </div>
  <form class="manage-add" id="manageAddForm">
    <input class="manage-name" name="name" placeholder="新类别名称，如：旅行" maxlength="16" required />
    <input class="manage-en" name="en" placeholder="英文，如：TRAVEL" maxlength="16" required />
    <button class="btn primary" type="submit">新增类别</button>
  </form>
  <p class="fineprint">删除类别会同时移除其中的照片条目（原图文件保留在服务器上）。照片通过导入脚本添加，EXIF 仅展示机型、参数、时间与省市。</p>
</div>`;
    wrap(modal);
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    $("[data-manage-close]", modal)?.addEventListener("click", () => closeManager());
    $$("[data-cat-del]", modal).forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.getAttribute("data-cat-del");
        const cat = doc.categories.find((c) => c.id === id);
        if (!cat || !confirm(`删除类别「${cat.name}」？`)) return;
        try {
          await api(`/api/go/collections/categories/${encodeURIComponent(id)}`, { method: "DELETE" });
          await refresh();
          renderManager();
          toast("类别已删除");
        } catch (error: any) {
          toast(error.message || "删除失败");
        }
      }),
    );
    $$("[data-cat-save]", modal).forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.getAttribute("data-cat-save");
        const row = $(`[data-cat-row="${CSS.escape(id)}"]`, modal);
        const name = row?.querySelector(".manage-name")?.value?.trim();
        const en = row?.querySelector(".manage-en")?.value?.trim();
        try {
          await api(`/api/go/collections/categories/${encodeURIComponent(id)}`, {
            method: "PATCH",
            body: JSON.stringify({ name, en }),
          });
          await refresh();
          toast("类别已保存");
        } catch (error: any) {
          toast(error.message || "保存失败");
        }
      }),
    );
    $("#manageAddForm", modal)?.addEventListener("submit", async (event: Event) => {
      event.preventDefault();
      const form = event.target as HTMLFormElement;
      const name = (form.elements.namedItem("name") as HTMLInputElement).value.trim();
      const en = (form.elements.namedItem("en") as HTMLInputElement).value.trim();
      if (!name || !en) return;
      try {
        await api("/api/go/collections/categories", { method: "POST", body: JSON.stringify({ name, en }) });
        await refresh();
        renderManager();
        toast("类别已创建");
      } catch (error: any) {
        toast(error.message || "创建失败");
      }
    });
  }

  function openManager() {
    if (getAuth()?.role !== "owner") {
      toast("仅站长可以管理收藏集");
      return;
    }
    renderManager();
  }

  function closeManager() {
    const modal = $("#modal-collections");
    if (!modal) return;
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
  }

  /* ---------- wiring ---------- */

  $("#collectionTabs")?.addEventListener("click", (event: Event) => {
    const button = (event.target as HTMLElement).closest("[data-cat]");
    if (!button) return;
    active = button.getAttribute("data-cat") || "all";
    render();
  });

  $("#collectionGallery")?.addEventListener("click", (event: Event) => {
    const tileEl = (event.target as HTMLElement).closest("[data-photo]");
    if (!tileEl) return;
    const id = tileEl.getAttribute("data-photo");
    const index = visible().findIndex((x) => x.photo.id === id);
    if (index >= 0) openViewer(index);
  });

  $("#collectionGallery")?.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const tileEl = (event.target as HTMLElement).closest("[data-photo]");
    if (!tileEl) return;
    event.preventDefault();
    const index = visible().findIndex((x) => x.photo.id === tileEl.getAttribute("data-photo"));
    if (index >= 0) openViewer(index);
  });

  $("#collectionsAdmin")?.addEventListener("click", () => openManager());

  render();
  refresh();

  return { render, refresh };
}





