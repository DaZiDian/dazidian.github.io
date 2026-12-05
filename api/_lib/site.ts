import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, body, clientIP, json, preflight, UA } from "./http.js";
import { verify } from "./jwt.js";
import { newId } from "./users.js";
import { one, query, rows } from "./db.js";
import { siteConfig } from "./config.js";
import { issueChallenge, powStatus, verifyPow, type PowProof } from "./pow.js";
import { mailConfigured, sendMail } from "./mail.js";

type Claims = { sub: string; role: string; scope?: string };

function auth(req: VercelRequest): Claims | null {
  const c = verify(bearer(req));
  if (!c || c.scope === "mfa") return null;
  return c as Claims;
}

function parts(req: VercelRequest): string[] {
  const injected = (req as VercelRequest & { __segs?: string[] }).__segs;
  if (injected) return injected;
  const url = String(req.url || "").split("?")[0];
  const m = url.match(/\/api\/(?:go\/)?site(?:\/(.*))?$/);
  return m && m[1] ? m[1].split("/").filter(Boolean) : [];
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  const p = parts(req);
  const head = p[0] || "";
  const method = req.method || "GET";
  const claims = auth(req);

  try {
    switch (head) {
      case "config":
        return json(res, 200, siteConfig());
      case "pow":
        if (method !== "POST") return json(res, 405, { error: "method_not_allowed" });
        return json(res, 200, issueChallenge(clientIP(req)));
      case "messages":
        return messages(req, res, method, p, claims);
      case "friends":
        return friends(req, res, method, p, claims);
      case "applications":
        return applications(req, res, method, p, claims);
      case "stats":
        return stats(req, res);
      case "likes":
        return likes(req, res, method, p, claims);
      case "music":
        return music(req, res, method, p, claims);
      case "playlists":
        return playlists(req, res, method, p, claims);
      case "settings":
        return settings(req, res, method, claims);
      case "meta":
        return meta(req, res, claims);
      case "users":
        return users(req, res, claims);
      case "mail":
        return mail(req, res, method, p, claims);
      default:
        return json(res, 404, { error: "not_found" });
    }
  } catch (err) {
    return json(res, 500, { error: "server_error", message: String((err as Error).message) });
  }
}

async function messages(
  req: VercelRequest,
  res: VercelResponse,
  method: string,
  p: string[],
  claims: Claims | null,
) {
  const id = p[1];
  if (!id && method === "GET") {
    const list = await rows(
      `select id, nickname, content, date, status, location, reply, email
         from messages where status = 'approved' order by created_at desc limit 200`,
    );
    return json(res, 200, { messages: list });
  }
  if (id === "mine" && method === "GET") {
    if (!claims) return json(res, 200, { messages: [] });
    const list = await rows(
      `select id, nickname, content, date, status, location, reply
         from messages where lower(email) = lower($1) order by created_at desc limit 100`,
      [claims.sub],
    );
    return json(res, 200, { messages: list });
  }
  if (!id && method === "POST") {
    const b = await body<{ nickname?: string; content?: string; email?: string }>(req);
    const nickname = String(b.nickname || "").trim().slice(0, 24) || "游客";
    const content = String(b.content || "").trim();
    if (!content) return json(res, 400, { error: "empty_content" });
    if (content.length > 1024) return json(res, 400, { error: "too_long" });
    const email = String(b.email || "").trim().toLowerCase();
    const role = claims?.role === "owner";
    if (!role) {
      const gate = await verifyPow((b as { pow?: PowProof }).pow);
      if (gate !== "ok") return json(res, powStatus(gate), { error: gate });
    }
    const status = role ? "approved" : "pending";
    const row = await one(
      `insert into messages (id, nickname, content, date, status, ua, ip, email, created_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8, now()) returning *`,
      [newId(), nickname, content, today(), status, UA(req).slice(0, 200), clientIP(req), email],
    );
    return json(res, 200, { status, message: row });
  }
  if (id && (method === "PATCH" || method === "DELETE")) {
    if (!claims) return json(res, 401, { error: "unauthorized" });
    const row = await one<{ email: string; nickname: string }>("select email, nickname from messages where id = $1", [id]);
    if (!row) return json(res, 404, { error: "not_found" });
    const owner = claims.role === "owner";
    if (!owner && row.email.toLowerCase() !== claims.sub.toLowerCase()) {
      return json(res, 403, { error: "forbidden" });
    }
    if (method === "DELETE") {
      await query("delete from messages where id = $1", [id]);
      return json(res, 200, { ok: true });
    }
    const b = await body<{ content?: string; status?: string; reply?: string }>(req);
    if (owner && typeof b.status === "string") {
      const status = ["approved", "pending", "hidden"].includes(b.status) ? b.status : "pending";
      const updated = await one("update messages set status = $2 where id = $1 returning *", [id, status]);
      return json(res, 200, { message: updated });
    }
    if (owner && typeof b.reply === "string") {
      const updated = await one("update messages set reply = $2 where id = $1 returning *", [id, b.reply.slice(0, 500)]);
      return json(res, 200, { message: updated });
    }
    const content = String(b.content || "").trim();
    if (!content) return json(res, 400, { error: "empty_content" });
    const updated = await one("update messages set content = $2 where id = $1 returning *", [id, content]);
    return json(res, 200, { message: updated });
  }
  return json(res, 405, { error: "method_not_allowed" });
}

async function friends(
  req: VercelRequest,
  res: VercelResponse,
  method: string,
  p: string[],
  claims: Claims | null,
) {
  const sub = p[1] || "";
  if (sub === "health") {
    if (method === "GET") {
      const list = await rows(
        "select url, status, latency_ms, ok, error, checked_at from friend_health order by url",
      );
      return json(res, 200, { health: list });
    }
    if (!claims || claims.role !== "owner") return json(res, 401, { error: "unauthorized" });
    const list = await rows<{ url: string }>("select url from friends order by created_at");
    return json(res, 200, { queued: list.length });
  }
  if (sub === "claim" && method === "POST") {
    const b = await body<{ email?: string; url?: string }>(req);
    const email = String(b.email || "").trim().toLowerCase();
    const url = String(b.url || "").trim();
    const row = await one<{ name: string }>("select name from friends where lower(url) = lower($1)", [url]);
    if (!row || !mailConfigured()) return json(res, 200, { sent: false });
    const token = newId().replace(/-/g, "");
    await query("update friends set claim_token = $2, claim_exp = now() + interval '24 hours' where lower(url) = lower($1)", [url, token]);
    const cfg = siteConfig();
    await sendMail({
      to: email,
      subject: `【${cfg.name}】友链认领确认`,
      html: `<p>请打开链接完成认领：<a href="${cfg.url}/#/friends?claim=${token}">${cfg.url}/#/friends?claim=${token}</a></p>`,
    });
    return json(res, 200, { sent: true, to: email });
  }
  if (sub === "applications") {
    if (method === "POST") {
      const b = await body<Record<string, string>>(req);
      const name = String(b.name || "").trim();
      const url = String(b.url || "").trim();
      const email = String(b.email || "").trim().toLowerCase();
      if (!name || !url || !email) return json(res, 400, { error: "missing_fields" });
      await query(
        `insert into friend_apps (id, name, url, description, logo, email, message, date, status, ua, ip, created_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10, now())`,
        [newId(), name, url, String(b.desc || ""), String(b.logo || ""), email, String(b.message || ""), today(), UA(req).slice(0, 200), clientIP(req)],
      );
      return json(res, 200, { status: "pending" });
    }
    if (method === "GET") {
      if (!claims || claims.role !== "owner") return json(res, 401, { error: "unauthorized" });
      const list = await rows(
        `select id, name, url, description as desc, logo, email, message, date, status
           from friend_apps order by created_at desc limit 200`,
      );
      return json(res, 200, { applications: list });
    }
    return json(res, 405, { error: "method_not_allowed" });
  }

  const friendId = sub;
  if (friendId && (method === "PATCH" || method === "DELETE")) {
    const row = await one<{ id: string; url: string; owner_email: string | null }>(
      "select id, url, owner_email from friends where id = $1",
      [friendId],
    );
    if (!row) return json(res, 404, { error: "not_found" });
    const isOwner = claims?.role === "owner";
    const isMine = !!claims && (row.owner_email || "").toLowerCase() === claims.sub.toLowerCase();
    if (!isOwner && !isMine) return json(res, 401, { error: "unauthorized" });
    if (method === "DELETE") {
      await query("delete from friends where id = $1", [friendId]);
      await query("delete from friend_health where lower(url) = lower($1)", [row.url]);
      return json(res, 200, { ok: true });
    }
    const b = await body<Record<string, string>>(req);
    await query(
      `update friends set name = coalesce($2, name), description = coalesce($3, description),
         logo = coalesce($4, logo), url = coalesce($5, url) where id = $1`,
      [
        friendId,
        typeof b.name === "string" ? b.name : null,
        typeof b.desc === "string" ? b.desc : typeof b.description === "string" ? b.description : null,
        typeof b.logo === "string" ? b.logo : null,
        typeof b.url === "string" ? b.url : null,
      ],
    );
    return json(res, 200, { ok: true });
  }

  if (method === "GET") {
    const list = await rows(
      "select id, name, url, description as desc, logo, since from friends order by created_at",
    );
    return json(res, 200, { friends: list, recent: [] });
  }
  return json(res, 405, { error: "method_not_allowed" });
}

async function applications(
  req: VercelRequest,
  res: VercelResponse,
  method: string,
  p: string[],
  claims: Claims | null,
) {
  const sub = p[1] || "";
  if (sub === "mine") {
    if (!claims) return json(res, 200, { applications: [] });
    const list = await rows(
      `select id, name, url, description as desc, logo, email, message, date, status
         from friend_apps where lower(email) = lower($1) order by created_at desc`,
      [claims.sub],
    );
    return json(res, 200, { applications: list });
  }
  if (!claims || claims.role !== "owner") return json(res, 401, { error: "unauthorized" });
  if (!sub && method === "GET") {
    const list = await rows(
      `select id, name, url, description as desc, logo, email, message, date, status, ua, ip
         from friend_apps order by created_at desc limit 200`,
    );
    return json(res, 200, { applications: list });
  }
  const id = sub;
  const action = p[2] || "";
  if (id && (action === "approve" || action === "reject") && method === "POST") {
    const app = await one<Record<string, string>>("select * from friend_apps where id = $1", [id]);
    if (!app) return json(res, 404, { error: "not_found" });
    await query("update friend_apps set status = $2 where id = $1", [id, action === "approve" ? "approved" : "rejected"]);
    if (action === "approve") {
      await query(
        `insert into friends (id, name, url, description, logo, since, owner_email, created_at)
         values ($1,$2,$3,$4,$5,$6,$7, now())
         on conflict (url) do update set name = excluded.name, description = excluded.description, logo = excluded.logo`,
        [newId(), app.name, app.url, app.description || "", app.logo || "", today(), app.email],
      );
      await query("update friends set owner_email = $2 where lower(url) = lower($1)", [app.url, app.email]);
    }
    return json(res, 200, { ok: true, status: action === "approve" ? "approved" : "rejected" });
  }
  return json(res, 405, { error: "method_not_allowed" });
}

async function stats(_req: VercelRequest, res: VercelResponse) {
  const [msg, pend, fr, apps, cats, photos] = await Promise.all([
    one<{ n: string }>("select count(*)::text as n from messages where status = 'approved'"),
    one<{ n: string }>("select count(*)::text as n from messages where status = 'pending'"),
    one<{ n: string }>("select count(*)::text as n from friends"),
    one<{ n: string }>("select count(*)::text as n from friend_apps where status = 'pending'"),
    one<{ n: string }>("select count(*)::text as n from collection_categories"),
    one<{ n: string }>("select count(*)::text as n from collection_photos"),
  ]);
  return json(res, 200, {
    posts: 17,
    messages: Number(msg?.n || 0),
    messages_pending: Number(pend?.n || 0),
    friends: Number(fr?.n || 0),
    apps_pending: Number(apps?.n || 0),
    collections: Number(cats?.n || 0),
    photos: Number(photos?.n || 0),
  });
}

async function likes(
  req: VercelRequest,
  res: VercelResponse,
  method: string,
  p: string[],
  claims: Claims | null,
) {
  if (p[1] === "mine") {
    if (!claims) return json(res, 200, { likes: [] });
    const list = await rows("select kind, target, created_at from likes where lower(email) = lower($1)", [claims.sub]);
    return json(res, 200, { likes: list });
  }
  if (method === "GET") {
    const kind = String(req.query.kind || "photo");
    const list = await rows<{ target: string; n: string }>(
      "select target, count(*)::text as n from likes where kind = $1 group by target",
      [kind],
    );
    const counts: Record<string, number> = {};
    for (const r of list) counts[r.target] = Number(r.n);
    let mine: string[] = [];
    if (claims) {
      const m = await rows<{ target: string }>(
        "select target from likes where kind = $1 and lower(email) = lower($2)",
        [kind, claims.sub],
      );
      mine = m.map((x) => x.target);
    }
    return json(res, 200, { counts, mine });
  }
  if (method === "POST") {
    if (!claims) return json(res, 401, { error: "unauthorized" });
    const b = await body<{ kind?: string; target?: string }>(req);
    const kind = String(b.kind || "photo");
    const target = String(b.target || "");
    if (!target) return json(res, 400, { error: "missing_target" });
    const has = await one("select 1 from likes where lower(email) = lower($1) and kind = $2 and target = $3", [claims.sub, kind, target]);
    if (has) {
      await query("delete from likes where lower(email) = lower($1) and kind = $2 and target = $3", [claims.sub, kind, target]);
    } else {
      await query("insert into likes (email, kind, target) values ($1,$2,$3) on conflict do nothing", [claims.sub, kind, target]);
    }
    const c = await one<{ n: string }>("select count(*)::text as n from likes where kind = $1 and target = $2", [kind, target]);
    return json(res, 200, { liked: !has, count: Number(c?.n || 0) });
  }
  return json(res, 405, { error: "method_not_allowed" });
}

async function music(req: VercelRequest, res: VercelResponse, method: string, p: string[], claims: Claims | null) {
  if (method === "GET") {
    const list = await rows(
      "select id, title, artist, album, src, cover, lyrics, duration, position from songs order by position, created_at",
    );
    return json(res, 200, { songs: list });
  }
  if (!claims || claims.role !== "owner") return json(res, 401, { error: "unauthorized" });
  if (method === "POST") {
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
  const id = p[1];
  if (id && method === "DELETE") {
    await query("delete from songs where id = $1", [id]);
    return json(res, 200, { ok: true });
  }
  return json(res, 405, { error: "method_not_allowed" });
}

async function playlists(
  req: VercelRequest,
  res: VercelResponse,
  method: string,
  p: string[],
  claims: Claims | null,
) {
  if (!claims) return json(res, 401, { error: "unauthorized" });
  const id = p[1];
  const tail = p[2];
  if (!id && method === "GET") {
    const list = await rows(
      `select p.id, p.name, count(s.song_id)::int as count
         from playlists p left join playlist_songs s on s.playlist_id = p.id
        where lower(p.email) = lower($1) group by p.id, p.name order by p.created_at`,
      [claims.sub],
    );
    return json(res, 200, { playlists: list });
  }
  if (!id && method === "POST") {
    const b = await body<{ name?: string }>(req);
    const name = String(b.name || "").trim().slice(0, 40);
    if (!name) return json(res, 400, { error: "empty_name" });
    const row = await one(
      "insert into playlists (id, email, name) values ($1,$2,$3) returning id, name",
      [newId(), claims.sub, name],
    );
    return json(res, 200, { playlist: { ...row, songs: [] } });
  }
  const pl = await one<{ id: string; name: string; email: string }>("select * from playlists where id = $1", [id]);
  if (!pl) return json(res, 404, { error: "not_found" });
  if (pl.email.toLowerCase() !== claims.sub.toLowerCase()) return json(res, 403, { error: "forbidden" });

  if (!tail && method === "GET") {
    const songs = await rows(
      `select s.* from playlist_songs ps join songs s on s.id = ps.song_id
        where ps.playlist_id = $1 order by ps.position`,
      [id],
    );
    return json(res, 200, { playlist: { id: pl.id, name: pl.name, songs } });
  }
  if (!tail && method === "PATCH") {
    const b = await body<{ name?: string }>(req);
    const name = String(b.name || "").trim().slice(0, 40);
    if (!name) return json(res, 400, { error: "empty_name" });
    await query("update playlists set name = $2 where id = $1", [id, name]);
    return json(res, 200, { ok: true, name });
  }
  if (!tail && method === "DELETE") {
    await query("delete from playlists where id = $1", [id]);
    return json(res, 200, { ok: true });
  }
  if (tail === "songs" && method === "POST") {
    const b = await body<{ song_id?: string }>(req);
    const songId = String(b.song_id || "");
    if (!songId) return json(res, 400, { error: "missing_song" });
    const exists = await one("select 1 from songs where id = $1", [songId]);
    if (!exists) return json(res, 404, { error: "song_not_found" });
    const pos = await one<{ n: string }>("select coalesce(max(position),0)+1 as n from playlist_songs where playlist_id = $1", [id]);
    await query(
      "insert into playlist_songs (playlist_id, song_id, position) values ($1,$2,$3) on conflict do nothing",
      [id, songId, Number(pos?.n || 1)],
    );
    return json(res, 200, { ok: true });
  }
  if (tail === "songs" && p[3] && method === "DELETE") {
    await query("delete from playlist_songs where playlist_id = $1 and song_id = $2", [id, p[3]]);
    return json(res, 200, { ok: true });
  }
  return json(res, 405, { error: "method_not_allowed" });
}

async function settings(req: VercelRequest, res: VercelResponse, method: string, claims: Claims | null) {
  if (method === "GET") {
    const row = await one("select * from settings where id = 1");
    return json(res, 200, { settings: row || { title: "", description: "", icp: "", footer: "" } });
  }
  if (!claims || claims.role !== "owner") return json(res, 401, { error: "unauthorized" });
  const b = await body<Record<string, string>>(req);
  const row = await one(
    `insert into settings (id, title, description, icp, footer, updated_at)
     values (1,$1,$2,$3,$4, now())
     on conflict (id) do update set title = excluded.title, description = excluded.description,
       icp = excluded.icp, footer = excluded.footer, updated_at = now() returning *`,
    [String(b.title || ""), String(b.description || ""), String(b.icp || ""), String(b.footer || "")],
  );
  return json(res, 200, { settings: row });
}

async function meta(_req: VercelRequest, res: VercelResponse, claims: Claims | null) {
  if (!claims || claims.role !== "owner") return json(res, 401, { error: "unauthorized" });
  const [users, msgs, frs, apps, songs, cats, photos] = await Promise.all([
    one<{ n: string }>("select count(*)::text as n from users"),
    one<{ n: string }>("select count(*)::text as n from messages"),
    one<{ n: string }>("select count(*)::text as n from friends"),
    one<{ n: string }>("select count(*)::text as n from friend_apps where status = 'pending'"),
    one<{ n: string }>("select count(*)::text as n from songs"),
    one<{ n: string }>("select count(*)::text as n from collection_categories"),
    one<{ n: string }>("select count(*)::text as n from collection_photos"),
  ]);
  return json(res, 200, {
    users: Number(users?.n || 0),
    messages: Number(msgs?.n || 0),
    friends: Number(frs?.n || 0),
    apps_pending: Number(apps?.n || 0),
    songs: Number(songs?.n || 0),
    categories: Number(cats?.n || 0),
    photos: Number(photos?.n || 0),
    db: "postgres",
    mail: mailConfigured() ? "smtp" : "unconfigured",
  });
}

async function users(req: VercelRequest, res: VercelResponse, claims: Claims | null) {
  if (!claims || claims.role !== "owner") return json(res, 401, { error: "unauthorized" });
  if (req.method === "GET") {
    const list = await rows(
      `select email, name, role, verified, totp_enabled, created_at, last_login_at
         from users order by created_at`,
    );
    return json(res, 200, { users: list });
  }
  const id = String(req.query.email || "");
  if (req.method === "DELETE" && id) {
    await query("delete from users where lower(email) = lower($1) and role <> 'owner'", [id]);
    return json(res, 200, { ok: true });
  }
  return json(res, 405, { error: "method_not_allowed" });
}

async function mail(
  req: VercelRequest,
  res: VercelResponse,
  method: string,
  p: string[],
  claims: Claims | null,
) {
  if (p[1] === "test") {
    if (!claims || claims.role !== "owner") return json(res, 401, { error: "unauthorized" });
    if (!mailConfigured()) return json(res, 400, { error: "mail_not_configured" });
    const cfg = siteConfig();
    await sendMail({
      to: cfg.email || claims.sub,
      subject: `【${cfg.name}】测试邮件`,
      html: `<p>这是一封测试邮件，发送时间 ${new Date().toISOString()}</p>`,
    });
    return json(res, 200, { ok: true });
  }
  if (!claims || claims.role !== "owner") return json(res, 401, { error: "unauthorized" });
  return json(res, 200, { configured: mailConfigured() });
}