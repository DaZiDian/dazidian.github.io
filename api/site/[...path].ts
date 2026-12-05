import type { VercelRequest, VercelResponse } from "@vercel/node";
import { json, preflight } from "../_lib/http.js";
import site from "../_lib/site.js";
import collections from "../_lib/collections.js";

/**
 * Single entry for both content routers, so the deployment stays inside the
 * Hobby plan's 12-function budget.
 *
 *   /api/site/*        -> site router (messages, friends, likes, playlists, admin)
 *   /api/site/collections/* -> collections router
 * vercel.json rewrites the legacy /api/go/* prefix onto these paths.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  const url = String(req.url || "").split("?")[0];
  const m = url.match(/\/api\/(?:go\/)?site(?:\/(.*))?$/);
  const segs = m && m[1] ? m[1].split("/").filter(Boolean) : [];
  const injected = req as VercelRequest & { __segs?: string[] };

  if (segs[0] === "collections") {
    injected.__segs = segs.slice(1);
    return collections(req, res);
  }
  injected.__segs = segs;
  return site(req, res);
}
