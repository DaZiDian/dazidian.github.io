import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, body, json, preflight } from "../_lib/http.js";
import { verify } from "../_lib/jwt.js";
import { newId } from "../_lib/users.js";
import { one, query, rows } from "../_lib/db.js";
import { mailConfigured, sendMail } from "../_lib/mail.js";
import { siteConfig } from "../_lib/config.js";
import posts from "../_lib/posts-index.json" with { type: "json" };

type Claims = { sub: string; role: string; scope?: string };

/**
 * 控制台（admin.html / dashboard.html）仍在打的老路径，统一收在这里：
 *
 *   GET    /api/admin/posts               文章索引（只读，正文在构建时打包进前端）
 *   POST   /api/admin/music               新增曲目
 *   DELETE /api/admin/music/:id           删除曲目
 *   GET    /api/admin/friends             友链列表
 *   DELETE /api/admin/friends?url=...     删除友链
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  const action = String(req.query.action || "").toLowerCase();
  const claims = owner(req);
  if (!claims) return json(res, 401, { error: "unauthorized" });
  try {
    if (action === "posts") return postsRoute(req, res);
    if (action === "music") return musicRoute(req, res);
    if (action === "friends") return friendsRoute(req, res);
    if (action === "notify") return notifyRoute(req, res);
    if (action === "users") return usersRoute(req, res);
    return json(res, 404, { error: "not_found" });
  } catch (err) {
    return json(res, 500, { error: "server_error", message: String((err as Error).message) });
  }
}

function owner(req: VercelRequest): Claims | null {
  const claims = verify(bearer(req)) as Claims | null;
  if (!claims || claims.scope === "mfa" || claims.role !== "owner") return null;
  return claims;
}

function postsRoute(req: VercelRequest, res: VercelResponse) {
  const slug = String(req.query.b || "");
  if (req.method === "GET" && !slug) return json(res, 200, { posts });
  if (req.method === "GET" && slug) {
    const found = (posts as Array<{ slug: string }>).find((p) => p.slug === slug);
    return found ? json(res, 200, { post: found }) : json(res, 404, { error: "not_found" });
  }
  // 正文目前随前端构建打包，服务端不存文章表：写操作明确返回只读，避免控制台误以为成功。
  return json(res, 501, { error: "read_only", message: "文章正文目前随站点构建发布，服务端暂不支持在线编辑。" });
}

async function musicRoute(req: VercelRequest, res: VercelResponse) {
  const id = String(req.query.b || "");
  if (req.method === "POST" && !id) {
    const b = await body<Record<string, string | number>>(req);
    const pos = await one<{ n: string }>("select coalesce(max(position),0)+1 as n from songs");
    const row = await one(
      `insert into songs (id, title, artist, album, src, cover, lyrics, duration, position)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
      [
        newId(),
        String(b.title || "").slice(0, 80),
        String(b.artist || ""),
        String(b.album || ""),
        String(b.src || ""),
        String(b.cover || ""),
        String(b.lyrics || ""),
        Number(b.duration || 0),
        Number(pos?.n || 1),
      ],
    );
    return json(res, 200, { song: row });
  }
  if (req.method === "DELETE" && id) {
    await query("delete from songs where id = $1", [id]);
    return json(res, 200, { ok: true });
  }
  if (req.method === "GET") {
    const songs = await rows("select * from songs order by position, created_at");
    return json(res, 200, { songs });
  }
  return json(res, 405, { error: "method_not_allowed" });
}

async function notifyRoute(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  if (!mailConfigured()) return json(res, 400, { error: "mail_not_configured" });
  const cfg = siteConfig();
  const sent = await sendMail({
    to: cfg.email || "dazidian@vip.qq.com",
    subject: `【${cfg.name}】测试邮件`,
    html: `<p>这是一封测试邮件，发送时间 ${new Date().toISOString()}</p>`,
  });
  return json(res, 200, { ok: true, sent });
}

async function friendsRoute(req: VercelRequest, res: VercelResponse) {  const url = String(req.query.url || "");
  if (req.method === "DELETE" && url) {
    await query("delete from friends where lower(url) = lower($1)", [url]);
    await query("delete from friend_health where lower(url) = lower($1)", [url]);
    return json(res, 200, { ok: true });
  }
  if (req.method === "GET") {
    const friends = await rows("select id, name, url, description as desc, logo, since from friends order by created_at");
    return json(res, 200, { friends });
  }
  return json(res, 405, { error: "method_not_allowed" });
}

async function usersRoute(req: VercelRequest, res: VercelResponse) {
  const email = String(req.query.email || "").trim().toLowerCase();
  if (req.method === "DELETE" && email) {
    // oauth_accounts 用 user_email 且有 on delete cascade，先清 email_changes 再删用户即可。
    await query("delete from email_changes where lower(email) = lower($1) or lower(new_email) = lower($1)", [email]);
    const gone = await rows<{ id: string }>("delete from users where lower(email) = lower($1) returning id", [email]);
    return json(res, 200, { ok: true, deleted: gone.length });
  }
  return json(res, 405, { error: "method_not_allowed" });
}
