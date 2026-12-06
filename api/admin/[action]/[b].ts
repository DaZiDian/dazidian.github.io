import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, json, preflight } from "../../_lib/http.js";
import { verify } from "../../_lib/jwt.js";
import { rows, query } from "../../_lib/db.js";
import { siteConfig } from "../../_lib/config.js";

type Claims = { sub: string; role: string; scope?: string };

/**
 * 控制台的二级老路径：
 *   GET    /api/admin/posts/:slug     单篇索引（正文仍在前端包内）
 *   DELETE /api/admin/music/:id       删曲
 *   PATCH  /api/admin/posts/:slug     返回只读错误
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  const claims = verify(bearer(req)) as Claims | null;
  if (!claims || claims.scope === "mfa" || claims.role !== "owner") return json(res, 401, { error: "unauthorized" });

  const action = String(req.query.action || "").toLowerCase();
  const id = String(req.query.b || "");
  try {
    if (action === "music" && req.method === "DELETE" && id) {
      await query("delete from songs where id = $1", [id]);
      return json(res, 200, { ok: true });
    }
    if (action === "music" && req.method === "PATCH" && id) {
      const b = (req.body || {}) as Record<string, unknown>;
      const str = (k: string) => (typeof b[k] === "string" ? String(b[k]) : undefined);
      const changed = await rows<{ id: string }>(
        `update songs set
           title = coalesce($2, title),
           artist = coalesce($3, artist),
           album = coalesce($4, album),
           src = coalesce($5, src),
           cover = coalesce($6, cover),
           lyrics = coalesce($7, lyrics)
         where id = $1
         returning id`,
        [id, str("title"), str("artist"), str("album"), str("src"), str("cover"), str("lyrics")],
      );
      if (!changed.length) return json(res, 404, { error: "not_found" });
      return json(res, 200, { ok: true });
    }
    if (action === "posts") {
      return json(res, 501, { error: "read_only", message: "文章正文随站点构建发布，暂不支持在线编辑。" });
    }
    if (action === "friends" && req.method === "DELETE" && id) {
      await query("delete from friends where lower(url) = lower($1)", [id]);
      return json(res, 200, { ok: true, site: siteConfig().name });
    }
    return json(res, 404, { error: "not_found" });
  } catch (err) {
    return json(res, 500, { error: "server_error", message: String((err as Error).message) });
  }
}
