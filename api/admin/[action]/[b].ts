import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, json, preflight, body } from "../../_lib/http.js";
import { verify } from "../../_lib/jwt.js";
import { rows, query } from "../../_lib/db.js";
import { siteConfig } from "../../_lib/config.js";
import { deletePost, getPost, updatePost } from "../../_lib/posts.js";

type Claims = { sub: string; role: string; scope?: string };

/**
 * 控制台的二级路径：
 *   GET/PATCH/DELETE /api/admin/posts/:slug   在线文章（数据库）
 *   DELETE /api/admin/music/:id               删曲
 *   PATCH  /api/admin/music/:id               改曲
 *   DELETE /api/admin/friends/:url            删友链
 *
 * 文章已改为数据库驱动（api/_lib/posts.ts），与 /api/admin/posts 共用逻辑。
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  const claims = verify(bearer(req)) as Claims | null;
  if (!claims || claims.scope === "mfa" || claims.role !== "owner") return json(res, 401, { error: "unauthorized" });

  const action = String(req.query.action || "").toLowerCase();
  const id = String(req.query.b || "");
  try {
    if (action === "posts") {
      if (!id) return json(res, 400, { error: "missing_slug" });
      if (req.method === "GET") {
        const post = await getPost(id);
        if (!post) return json(res, 404, { error: "not_found" });
        return json(res, 200, { post });
      }
      if (req.method === "PATCH" || req.method === "PUT") {
        const patch = await body<Record<string, unknown>>(req);
        const post = await updatePost(id, {
          title: typeof patch.title === "string" ? patch.title : undefined,
          slug: typeof patch.slug === "string" ? patch.slug : undefined,
          date: typeof patch.date === "string" ? patch.date : undefined,
          excerpt: typeof patch.excerpt === "string" ? patch.excerpt : undefined,
          tags: Array.isArray(patch.tags) ? patch.tags.map(String) : undefined,
          status: patch.status === "draft" || patch.status === "published" ? patch.status : undefined,
          kind: typeof patch.kind === "string" ? patch.kind : undefined,
          content: typeof patch.content === "string" ? patch.content : undefined,
        });
        if (!post) return json(res, 404, { error: "not_found" });
        return json(res, 200, { post });
      }
      if (req.method === "DELETE") {
        const removed = await deletePost(id);
        if (!removed) return json(res, 404, { error: "not_found" });
        return json(res, 200, { ok: true, slug: removed });
      }
      return json(res, 405, { error: "method_not_allowed" });
    }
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
    if (action === "friends" && req.method === "DELETE" && id) {
      await query("delete from friends where lower(url) = lower($1)", [id]);
      return json(res, 200, { ok: true, site: siteConfig().name });
    }
    return json(res, 404, { error: "not_found" });
  } catch (err) {
    return json(res, 500, { error: "server_error", message: String((err as Error).message) });
  }
}
