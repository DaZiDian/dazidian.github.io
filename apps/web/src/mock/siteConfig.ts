// Site configuration comes from GET /api/go/site/config, which is built from
// .env on the Go side (SITE_*, SOCIAL_*, AUTH_OWNER_*). The demo markup ships
// with the original strings; applySiteConfig() rewrites those tokens in the DOM
// so a fresh deployment with a different .env shows the new brand without
// touching component code.

export type SiteConfig = {
  name: string;
  short_name: string;
  author: string;
  role: string;
  email: string;
  url: string;
  icp: string;
  tagline: string;
  location: string;
  coords: string;
  avatar: string;
  social: Record<string, string>;
  version: string;
};

export const DEFAULT_CONFIG: SiteConfig = {
  name: "DaZiDian's Blog — 春風若有憐花意，可否許我再少年？",
  short_name: "DAZIDIAN",
  author: "DaZiDian",
  role: "站长",
  email: "dazidian@vip.qq.com",
  url: "https://dz1d.vip",
  icp: "",
  tagline: "春风若有怜花意，可否许我再少年？",
  location: "QINGDAO, CN",
  coords: "36.06 N / 120.38 E",
  avatar: "/assets/avatar.jpg",
  social: {
    github: "https://github.com/DaZiDian",
    bilibili: "https://space.bilibili.com/386254163",
    email: "mailto:dazidian@vip.qq.com",
    qq: "https://wpa.qq.com/msgrd?v=3&uin=2489043224&site=qq&menu=yes",
    telegram: "https://t.me/dazidian",
    youtube: "https://www.youtube.com/@dazidian",
    twitch: "https://www.twitch.tv/dazidian",
    x: "https://x.com/dazidian",
    steam: "https://steamcommunity.com/id/dazidian",
    discord: "https://discord.gg/dazidian",
  },
  version: "2.0.0",
};

let current: SiteConfig = DEFAULT_CONFIG;

export function siteConfig(): SiteConfig {
  return current;
}

export async function loadSiteConfig(): Promise<SiteConfig> {
  try {
    const res = await fetch("/api/go/site/config", { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(String(res.status));
    const data = (await res.json()) as Partial<SiteConfig>;
    current = {
      ...DEFAULT_CONFIG,
      ...data,
      social: { ...DEFAULT_CONFIG.social, ...(data.social || {}) },
    };
    /* 老部署的 SITE_NAME 只有站名，没有副标题；被污染的值也一律回落到本地配置 */
    if (!current.name.startsWith("DaZiDian's Blog")) current.name = DEFAULT_CONFIG.name;
  } catch {
    current = DEFAULT_CONFIG;
  }
  return current;
}

const SKIP_SELECTOR = ".md-body, pre, code, textarea, input, script, style, .footer-brand, [data-no-cfg]";

function replaceText(cfg: SiteConfig) {
  const host = (() => {
    try {
      return new URL(cfg.url).host;
    } catch {
      return "dz1d.vip";
    }
  })();

  const pairs: Array<[string, string]> = [
    /* 只有「光秃秃的品牌名」才替换；已带副标题的整名不能被再次替换，否则每次
       导航重跑一次就会在名字后面再叠一段 tagline */
    ["DaZiDian's Blog", cfg.name],
    ["DAZIDIAN'S BLOG", cfg.short_name.toUpperCase() + "'S BLOG"],
    ["DAZIDIAN's Blog", cfg.name],
    ["DAZIDIAN", cfg.short_name.toUpperCase()],
    ["DaZiDian", cfg.author],
    ["dz1d.vip", host],
    ["36.06 N / 120.38 E", cfg.coords],
    ["QINGDAO, CN", cfg.location],
    ["dazidian@vip.qq.com", cfg.email],
    ["鲁 ICP 备 2026XXXXXX 号", cfg.icp],
    ["春风若有怜花意，可否许我再少年？", cfg.tagline],
  ].filter(([from, to]) => from !== to) as Array<[string, string]>;

  if (!pairs.length) return;

  const BRAND = "DaZiDian's Blog";
  /* 只有“光秃秃的品牌名”才替换：已经带“— 副标题”的整名不再二次替换，
     否则每次路由重跑 applySiteConfig 都会在名字后面再叠一段 tagline */
  const brandRe = /\bDaZiDian's Blog(?!\s*[—–-]\s*)/g;

  /* 让替换幂等：先把已经替换过的目标值藏起来，替换完再接回去 */
  const guard = (text: string) => {
    let next = text;
    pairs.forEach(([from], i) => {
      if (from === BRAND) return;
      const to = pairs[i][1];
      if (to) next = next.split(to).join(`\u0000KEEP${i}\u0000`);
    });
    next = next.replace(brandRe, () => `\u0000KEEP${pairs.findIndex(([from]) => from === BRAND)}\u0000`);
    pairs.forEach(([from, to], i) => {
      if (from === BRAND) return;
      next = next.split(from).join(to);
    });
    pairs.forEach(([, to], i) => {
      if (to) next = next.split(`\u0000KEEP${i}\u0000`).join(to);
    });
    /* 兜底：历史遗留的重复签名（不论是哪种破折号）收敛成一段 */
    if (cfg.tagline) {
      const esc = cfg.tagline.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      next = next.replace(new RegExp(`(${cfg.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?:\\s*[—–-]\\s*${esc})+`, "g"), "$1");
    }
    return next;
  };

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parent = node.parentElement;
    if (!parent || parent.closest(SKIP_SELECTOR)) continue;
    if (pairs.some(([from]) => node.nodeValue && node.nodeValue.includes(from))) nodes.push(node);
  }
  nodes.forEach(node => {
    const text = guard(node.nodeValue || "");
    if (text !== node.nodeValue) node.nodeValue = text;
  });

  // attributes: aria-label / alt / placeholder / title
  document.querySelectorAll<HTMLElement>("[aria-label],[alt],[title],[placeholder]").forEach(el => {
    if (el.closest(SKIP_SELECTOR)) return;
    ["aria-label", "alt", "title", "placeholder"].forEach(attr => {
      const v = el.getAttribute(attr);
      if (!v) return;
      const next = guard(v);
      if (next !== v) el.setAttribute(attr, next);
    });
  });

  // 备案号留空时整行隐藏，拿到真实备案后再配置 SITE_ICP 就会自动出现
  document.querySelectorAll<HTMLElement>("[data-icp]").forEach(el => {
    el.hidden = !cfg.icp;
    if (!cfg.icp) el.textContent = "";
  });

  /* 页脚品牌行由 React 每次路由重建（品牌 + 破折号 + 副标题三个节点），
     单纯做字符串替换会把副标题再叠一遍；这里直接写死整行内容，
     无论重渲染几次都只有一段签名。 */
  document.querySelectorAll<HTMLElement>(".footer-brand b").forEach(el => {
    if (el.textContent !== cfg.name) el.textContent = cfg.name;
  });
}

function replaceSocial(cfg: SiteConfig) {
  const map: Array<[string, string]> = [
    ["mailto:dazidian@vip.qq.com", cfg.social.email || (cfg.email ? `mailto:${cfg.email}` : "")],
    ["github.com/DaZiDian", cfg.social.github],
    ["space.bilibili.com/386254163", cfg.social.bilibili],
    ["wpa.qq.com/msgrd", cfg.social.qq],
    ["steamcommunity.com/id/dazidian", cfg.social.steam],
    ["t.me/dazidian", cfg.social.telegram],
    ["youtube.com/@dazidian", cfg.social.youtube],
    ["twitch.tv/dazidian", cfg.social.twitch],
    ["x.com/dazidian", cfg.social.x],
    ["discord.gg/dazidian", cfg.social.discord],
  ];
  document.querySelectorAll<HTMLAnchorElement>("a.social, a[data-social]").forEach(a => {
    const href = a.getAttribute("href") || "";
    for (const [needle, target] of map) {
      if (!needle || !href.includes(needle)) continue;
      if (!target) {
        // explicitly disabled in .env → hide the icon, but keep href so later
        // config loads (or a re-apply) can still match and restore it
        a.style.display = "none";
      } else {
        a.style.display = "";
        a.setAttribute("href", target);
      }
      break;
    }
  });
  document.querySelectorAll<HTMLImageElement>("img.brand-avatar, img.avatar, img.me-avatar").forEach(img => {
    if (cfg.avatar) img.src = cfg.avatar;
    img.alt = cfg.author;
  });
}

export function applySiteConfig(cfg: SiteConfig = current) {
  replaceSocial(cfg);
  replaceText(cfg);
  const w = window as Window & { V2_SITE_NAME?: string; V2_SITE_SHORT?: string };
  w.V2_SITE_NAME = cfg.name;
  w.V2_SITE_SHORT = cfg.short_name;
  const homeTitle = /^DaZiDian's Blog/.test(document.title);
  const suffix = / — DaZiDian's Blog.*$/;
  const brand = "DaZiDian's Blog";
  const tail = cfg.name.startsWith(brand) ? brand : cfg.name;
  if (suffix.test(document.title)) document.title = document.title.replace(suffix, ` — ${tail}`);
  else if (homeTitle) document.title = cfg.name;
  const desc = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (desc && cfg.tagline) desc.content = `${cfg.name} — ${cfg.tagline}`;
}
