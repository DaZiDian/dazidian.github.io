import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, body, json, preflight } from "./http.js";
import { verify } from "./jwt.js";
import { one, query, rows } from "./db.js";
import { newId } from "./users.js";

type Claims = { sub: string; role: string; scope?: string };

function owner(req: VercelRequest): boolean {
  const c = verify(bearer(req)) as Claims | null;
  return !!c && c.scope !== "mfa" && c.role === "owner";
}

function parts(req: VercelRequest): string[] {
  const injected = (req as VercelRequest & { __segs?: string[] }).__segs;
  if (injected) return injected;
  const url = String(req.url || "").split("?")[0];
  const m = url.match(/\/api\/(?:go\/)?collections(?:\/(.*))?$/);
  return m && m[1] ? m[1].split("/").filter(Boolean) : [];
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  const p = parts(req);
  const method = req.method || "GET";

  try {
    if (!p.length && method === "GET") return list(res);
    if (p[0] === "categories") return categories(req, res, method, p);
    if (p[0] === "photos") return photos(req, res, method, p);
    return json(res, 404, { error: "not_found" });
  } catch (err) {
    return json(res, 500, { error: "server_error", message: String((err as Error).message) });
  }
}

async function list(res: VercelResponse) {
  const cats = await rows(
    "select id, name, en, position from collection_categories order by position, name",
  );
  const photos = await rows(
    `select id, category_id, src, pattern, label, title, date, note, meta, position
       from collection_photos order by position, date desc`,
  );
  const categories = cats.map((c: Record<string, unknown>) => ({
    ...c,
    photos: photos.filter((ph: Record<string, unknown>) => ph.category_id === c.id),
  }));
  return json(res, 200, { categories });
}

async function categories(req: VercelRequest, res: VercelResponse, method: string, p: string[]) {
  const id = p[1];
  if (!id && method === "GET") {
    const cats = await rows(
      `select c.id, c.name, c.en, c.position, count(ph.id)::int as count
         from collection_categories c left join collection_photos ph on ph.category_id = c.id
        group by c.id order by c.position, c.name`,
    );
    return json(res, 200, { categories: cats });
  }
  if (!owner(req)) return json(res, 401, { error: "unauthorized" });
  if (!id && method === "POST") {
    const b = await body<{ name?: string; en?: string }>(req);
    const name = String(b.name || "").trim().slice(0, 16);
    const en = String(b.en || "").trim().toUpperCase().slice(0, 16);
    if (!name || !en) return json(res, 400, { error: "missing_fields" });
    const pos = await one<{ n: string }>("select coalesce(max(position),0)+1 as n from collection_categories");
    const row = await one(
      "insert into collection_categories (id, name, en, position) values ($1,$2,$3,$4) returning *",
      [newId(), name, en, Number(pos?.n || 1)],
    );
    return json(res, 200, { category: row });
  }
  if (id && method === "PATCH") {
    const b = await body<{ name?: string; en?: string }>(req);
    const row = await one(
      "update collection_categories set name = coalesce(nullif($2,''), name), en = coalesce(nullif($3,''), en) where id = $1 returning *",
      [id, String(b.name || "").trim(), String(b.en || "").trim().toUpperCase()],
    );
    return json(res, 200, { category: row });
  }
  if (id && method === "DELETE") {
    await query("delete from collection_categories where id = $1", [id]);
    return json(res, 200, { ok: true });
  }
  return json(res, 405, { error: "method_not_allowed" });
}

async function photos(req: VercelRequest, res: VercelResponse, method: string, p: string[]) {
  const id = p[1];
  if (!id && method === "GET") {
    const list = await rows(
      `select id, category_id, src, pattern, label, title, date, note, meta, position
         from collection_photos order by position, date desc`,
    );
    return json(res, 200, { photos: list });
  }
  if (!owner(req)) return json(res, 401, { error: "unauthorized" });
  if (!id && method === "POST") {
    const b = await body<Record<string, string>>(req);
    const cat = String(b.category || "");
    if (!cat) return json(res, 400, { error: "missing_category" });
    const pos = await one<{ n: string }>("select coalesce(max(position),0)+1 as n from collection_photos");
    const wantedId = /^p-[a-z0-9_-]{4,80}$/i.test(String(b.id || "")) ? String(b.id) : newId();
    const wantedPos = Number.isFinite(Number(b.position)) ? Number(b.position) : Number(pos?.n || 1);
    try {
      const row = await one(
        `insert into collection_photos (id, category_id, src, pattern, label, title, date, note, meta, position)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10) returning *`,
        [
          wantedId,
          cat,
          String(b.src || ""),
          String(b.pattern || "p1"),
          String(b.label || ""),
          String(b.title || ""),
          String(b.date || ""),
          String(b.note || ""),
          JSON.stringify(b.meta ? JSON.parse(String(b.meta)) : {}),
          wantedPos,
        ],
      );
      return json(res, 200, { photo: row });
    } catch (err) {
      if (String((err as { code?: string }).code) === "23505") return json(res, 409, { error: "exists" });
      throw err;
    }
  }
  if (id && method === "PATCH") {
    const b = await body<Record<string, string>>(req);
    const row = await one(
      `update collection_photos set
         title = coalesce(nullif($2,''), title),
         label = coalesce(nullif($3,''), label),
         date = coalesce(nullif($4,''), date),
         note = coalesce(nullif($5,''), note),
         category_id = coalesce(nullif($6,''), category_id),
         position = coalesce($7::int, position)
       where id = $1 returning *`,
      [id, String(b.title || "").trim(), String(b.label || "").trim(), String(b.date || "").trim(), String(b.note || "").trim(), String(b.category || ""), Number.isFinite(Number(b.position)) ? Number(b.position) : null],
    );
    return json(res, 200, { photo: row });
  }
  if (id && method === "DELETE") {
    await query("delete from collection_photos where id = $1", [id]);
    return json(res, 200, { ok: true });
  }
  return json(res, 405, { error: "method_not_allowed" });
}