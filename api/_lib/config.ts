export type SiteConfig = {
  name: string;
  short: string;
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

const env = (key: string, fallback = ""): string => (process.env[key] ?? fallback).trim();

/** Everything user-specific comes from env so the repo stays reusable. */
export function siteConfig(): SiteConfig {
  return {
    name: env("SITE_NAME", "DaZiDian's Blog"),
    short: env("SITE_SHORT_NAME", "DZID"),
    author: env("SITE_AUTHOR", "DaZiDian"),
    role: env("SITE_ROLE", "站长"),
    email: env("SITE_EMAIL", ""),
    url: env("SITE_URL", "https://dz1d.vip").replace(/\/$/, ""),
    icp: /X{3,}/i.test(env("SITE_ICP", "")) ? "" : env("SITE_ICP", ""),
    tagline: env("SITE_TAGLINE", ""),
    location: env("SITE_LOCATION", ""),
    coords: env("SITE_COORDS", ""),
    avatar: env("SITE_AVATAR", "/assets/avatar.jpg"),
    social: {
      github: env("SOCIAL_GITHUB", ""),
      bilibili: env("SOCIAL_BILIBILI", ""),
      email: env("SOCIAL_EMAIL", "") || (env("SITE_EMAIL", "") ? `mailto:${env("SITE_EMAIL", "")}` : ""),
      qq: env("SOCIAL_QQ", ""),
      wechat: env("SOCIAL_WECHAT", ""),
      telegram: env("SOCIAL_TELEGRAM", ""),
      youtube: env("SOCIAL_YOUTUBE", ""),
      twitch: env("SOCIAL_TWITCH", ""),
      x: env("SOCIAL_X", ""),
      steam: env("SOCIAL_STEAM", ""),
      discord: env("SOCIAL_DISCORD", ""),
    },
    version: env("SITE_VERSION", "2.0.0"),
  };
}

export function ownerEmails(): string[] {
  return env("AUTH_OWNER_EMAILS")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function apiBase(reqHost?: string): string {
  const explicit = env("APP_API_BASE");
  if (explicit) return explicit.replace(/\/$/, "");
  const site = env("SITE_URL", "https://dz1d.vip").replace(/\/$/, "");
  return site;
}
