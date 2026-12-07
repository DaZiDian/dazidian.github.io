import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, body, json, preflight } from "../_lib/http.js";
import { verify } from "../_lib/jwt.js";
import { newId } from "../_lib/users.js";
import { one, query, rows } from "../_lib/db.js";
import { mailConfigured, sendMail } from "../_lib/mail.js";
import { siteConfig } from "../_lib/config.js";
import { deletePost, getPost, listPosts, savePost, updatePost } from "../_lib/posts.js";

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
  return handlePosts(req, res);
}

async function handlePosts(req: VercelRequest, res: VercelResponse) {
  const slug = String(req.query.b || "");
  try {
    if (req.method === "GET" && !slug) {
      const list = await listPosts();
      return json(res, 200, {
        posts: list.map(({ content, ...rest }) => rest),
      });
    }
    if (req.method === "GET" && slug) {
      const found = await getPost(slug);
      return found ? json(res, 200, { post: found }) : json(res, 404, { error: "not_found" });
    }
    if (req.method === "POST") {
      const b = await body<Record<string, unknown>>(req);
      if (!String(b.title || "").trim()) return json(res, 400, { error: "title_required" });
      const post = await savePost({
        slug: b.slug ? String(b.slug) : undefined,
        title: String(b.title),
        date: b.date ? String(b.date) : undefined,
        tags: (b.tags as string[]) || [],
        status: b.status ? String(b.status) : "published",
        kind: b.kind ? String(b.kind) : "blog",
        excerpt: b.excerpt ? String(b.excerpt) : "",
        content: b.content ? String(b.content) : "",
      });
      return json(res, 200, { post });
    }
    if (req.method === "PATCH" || req.method === "PUT") {
      if (!slug) return json(res, 400, { error: "slug_required" });
      const b = await body<Record<string, unknown>>(req);
      const patch: Record<string, unknown> = {};
      for (const key of ["title", "date", "status", "kind", "excerpt", "content"]) {
        if (b[key] !== undefined) patch[key] = String(b[key]);
      }
      if (b.tags !== undefined) patch.tags = b.tags as string[];
      const post = await updatePost(slug, patch as never);
      return post ? json(res, 200, { post }) : json(res, 404, { error: "not_found" });
    }
    if (req.method === "DELETE" && slug) {
      const ok = await deletePost(slug);
      return ok ? json(res, 200, { ok: true }) : json(res, 404, { error: "not_found" });
    }
    return json(res, 405, { error: "method_not_allowed" });
  } catch (err) {
    return json(res, 500, { error: "posts_failed", message: String((err as Error).message) });
  }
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

async function friendsRoute(req: VercelRequest, res: VercelResponse) {
  const url = String(req.query.url || "").trim();
  const b = req.method === "GET" || req.method === "DELETE" ? {} : await body<Record<string, string>>(req);
  const name = String(b.name || "").trim();
  const nextUrl = String(b.url || "").trim();
  const desc = String(b.desc ?? b.description ?? "").trim();
  const logo = String(b.logo || "").trim();
  const since = String(b.since || "").trim();

  if (req.method === "POST") {
    if (!name || !/^https?:\/\//i.test(nextUrl)) return json(res, 400, { error: "invalid_friend" });
    const exists = await one<{ id: string }>("select id from friends where lower(url) = lower($1)", [nextUrl]);
    if (exists) return json(res, 409, { error: "url_exists" });
    await query(
      "insert into friends (id, name, url, description, logo, since) values ($1, $2, $3, $4, $5, $6)",
      [newId(), name.slice(0, 80), nextUrl.slice(0, 300), desc.slice(0, 200), logo.slice(0, 300), since.slice(0, 40)],
    );
    return json(res, 201, { ok: true });
  }
  if ((req.method === "PATCH" || req.method === "PUT") && url) {
    if (!name || !/^https?:\/\//i.test(nextUrl)) return json(res, 400, { error: "invalid_friend" });
    const clash = await one<{ id: string }>(
      "select id from friends where lower(url) = lower($1) and lower(url) <> lower($2)",
      [nextUrl, url],
    );
    if (clash) return json(res, 409, { error: "url_exists" });
    const changed = await rows<{ id: string }>(
      "update friends set name = $1, url = $2, description = $3, logo = $4, since = $5 where lower(url) = lower($6) returning id",
      [name.slice(0, 80), nextUrl.slice(0, 300), desc.slice(0, 200), logo.slice(0, 300), since.slice(0, 40), url],
    );
    return changed.length ? json(res, 200, { ok: true }) : json(res, 404, { error: "not_found" });
  }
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
  if ((req.method === "PATCH" || req.method === "PUT") && email) {
    const b = await body<{ role?: string }>(req);
    const role = String(b.role || "").toLowerCase();
    if (role !== "owner" && role !== "user") return json(res, 400, { error: "invalid_role" });
    if (role === "user") {
      // 不允许把最后一个站长降级，否则站点会永久失去管理入口。
      const left = await one<{ n: string }>(
        "select count(*)::text as n from users where role = 'owner' and lower(email) <> lower($1)",
        [email],
      );
      if (!left || Number(left.n) < 1) return json(res, 409, { error: "last_owner" });
    }
    const changed = await rows<{ id: string }>(
      "update users set role = $1 where lower(email) = lower($2) returning id",
      [role, email],
    );
    return changed.length ? json(res, 200, { ok: true, role }) : json(res, 404, { error: "not_found" });
  }
  if (req.method === "DELETE" && email) {
    const self = await one<{ n: string }>(
      "select count(*)::text as n from users where role = 'owner' and lower(email) <> lower($1)",
      [email],
    );
    const target = await one<{ role: string }>("select role from users where lower(email) = lower($1)", [email]);
    if (target?.role === "owner" && (!self || Number(self.n) < 1)) return json(res, 409, { error: "last_owner" });
    // oauth_accounts 用 user_email 且有 on delete cascade，先清 email_changes 再删用户即可。
    await query("delete from email_changes where lower(email) = lower($1) or lower(new_email) = lower($1)", [email]);
    const gone = await rows<{ id: string }>("delete from users where lower(email) = lower($1) returning id", [email]);
    return json(res, 200, { ok: true, deleted: gone.length });
  }
  if (req.method === "GET") {
    const users = await rows(
      `select id, email, name, role, verified, totp_enabled, created_at,
              (select count(*)::int from oauth_accounts oa where oa.user_email = u.email) as oauth_count
         from users u order by created_at`,
    );
    return json(res, 200, { users });
  }
  return json(res, 405, { error: "method_not_allowed" });
}
