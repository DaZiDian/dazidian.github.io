import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, body, json, preflight } from "../_lib/http.js";
import { rows } from "../_lib/db.js";
import { siteConfig } from "../_lib/config.js";
import { verify } from "../_lib/jwt.js";
import postsIndex from "../_lib/posts-index.json" with { type: "json" };
import { getPost, listPosts } from "../_lib/posts.js";

/**
 * Small meta endpoints, grouped in one function to stay inside the Hobby
 * plan's 12-function budget.
 *
 *   /api/health  -> /api/meta/health
 *   /api/config  -> /api/meta/config
 *   /api/meta/seed (owner only, one-off data import)
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  const action = String((req.query as Record<string, unknown>).action || "");

  if (action === "health") {
    let dbOk = false;
    let dbError = "";
    try {
      await rows("select 1 as ok");
      dbOk = true;
    } catch (err) {
      dbError = err instanceof Error ? err.message : String(err);
    }
    return json(res, 200, {
      ok: true,
      service: "dazidian-vercel",
      version: process.env.SITE_VERSION || "2.0.0",
      db: dbOk,
      db_error: dbError,
    });
  }

  if (action === "config") {
    if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });
    return json(res, 200, siteConfig());
  }

  if (action === "oauth") {
    if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });
    const on = (v?: string) => !!v && v.length > 6;
    return json(res, 200, {
      github: on(process.env.GITHUB_CLIENT_ID) && on(process.env.GITHUB_CLIENT_SECRET),
      google: on(process.env.GOOGLE_CLIENT_ID) && on(process.env.GOOGLE_CLIENT_SECRET),
      microsoft: on(process.env.MICROSOFT_CLIENT_ID) && on(process.env.MICROSOFT_CLIENT_SECRET),
      qq: false,
    });
  }

  if (action === "posts") {
    // 在线发布的文章存在 app.posts；数据库不可用时退回构建期索引，保证站点永远有内容。
    if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });
    try {
      const list = await listPosts();
      const published = list.filter((post) => post.status === "published");
      if (published.length) {
        return json(res, 200, {
          posts: published.map(({ content, ...rest }) => rest),
          count: published.length,
        });
      }
    } catch {
      /* fall through to the bundled index */
    }
    return json(res, 200, { posts: postsIndex, count: (postsIndex as unknown[]).length });
  }

  if (action === "post") {
    if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });
    const slug = String((req.query as Record<string, unknown>).slug || "");
    if (!slug) return json(res, 400, { error: "slug_required" });
    try {
      const post = await getPost(slug);
      if (post && post.status === "published") return json(res, 200, { post });
    } catch {
      /* fall through */
    }
    const fallback = (postsIndex as Array<{ slug: string }>).find((p) => p.slug === slug);
    return fallback ? json(res, 200, { post: fallback }) : json(res, 404, { error: "not_found" });
  }

  if (action === "seed") {
    if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
    const claims = verify(bearer(req)) as { sub?: string; role?: string; scope?: string } | null;
    if (!claims || claims.role !== "owner" || claims.scope === "mfa") {
      return json(res, 403, { error: "forbidden" });
    }
    const payload = await body<{
      messages?: Array<Record<string, unknown>>;
      likes?: Array<Record<string, unknown>>;
      settings?: Record<string, string>;
      playlists?: Array<{ id: string; email: string; name: string; songs?: string[] }>;
      friends?: Array<Record<string, unknown>>;
    }>(req);
    let messages = 0;
    let likes = 0;
    let playlists = 0;
    let friends = 0;

    for (const m of payload.messages || []) {
      const r = await rows(
        `insert into messages (id, nickname, content, date, status, location, email, reply)
         values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (id) do nothing returning id`,
        [
          String(m.id), String(m.nickname || ""), String(m.content || ""),
          String(m.date || ""), String(m.status || "approved"),
          String(m.location || ""), String(m.email || ""), String(m.reply || ""),
        ],
      );
      messages += r.length;
    }

    for (const l of payload.likes || []) {
      const r = await rows(
        `insert into likes (email, kind, target) values ($1,$2,$3)
         on conflict (email, kind, target) do nothing returning email`,
        [String(l.email || ""), String(l.kind || "photo"), String(l.target || "")],
      );
      likes += r.length;
    }

    for (const f of payload.friends || []) {
      const r = await rows(
        `insert into friends (id, name, url, description, logo, since)
         values ($1,$2,$3,$4,$5,$6) on conflict (id) do nothing returning id`,
        [
          String(f.id), String(f.name || ""), String(f.url || ""),
          String(f.description || ""), String(f.logo || ""), String(f.since || ""),
        ],
      );
      friends += r.length;
    }

    if (payload.settings) {
      const s = payload.settings;
      await rows(
        `insert into settings (id, title, description, icp, footer)
         values (1,$1,$2,$3,$4)
         on conflict (id) do update set title=excluded.title, description=excluded.description,
           icp=excluded.icp, footer=excluded.footer, updated_at=now()`,
        [s.title || "", s.description || "", s.icp || "", s.footer || ""],
      );
    }

    for (const p of payload.playlists || []) {
      const r = await rows(
        `insert into playlists (id, email, name) values ($1,$2,$3)
         on conflict (id) do nothing returning id`,
        [p.id, p.email, p.name],
      );
      playlists += r.length;
      let pos = 0;
      for (const song of p.songs || []) {
        await rows(
          `insert into playlist_songs (playlist_id, song_id, position)
           select $1,$2,$3 where exists (select 1 from songs where id = $2)
           on conflict do nothing`,
          [p.id, song, pos++],
        );
      }
    }

    return json(res, 200, { ok: true, messages, likes, friends, playlists });
  }

  return json(res, 404, { error: "not_found" });
}
