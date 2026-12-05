import type { VercelRequest, VercelResponse } from "@vercel/node";
import { json, preflight } from "./_lib/http.js";
import site from "./_lib/site.js";
import collections from "./_lib/collections.js";

/**
 * One catch-all keeps the deployment inside the Hobby 12-function budget.
 * /api/site/*        -> site router (messages, friends, likes, playlists, admin)
 * /api/collections/* -> collections router (categories, photos)
 * vercel.json rewrites the legacy /api/go/* prefix onto /api/*.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  const url = String(req.url || "").split("?")[0];
  const match = url.match(/\/api\/(?:go\/)?(.*)$/);
  const segs = match && match[1] ? match[1].split("/").filter(Boolean) : [];
  const head = segs[0] || "";

  const rest = segs.slice(1);
  (req as VercelRequest & { __segs?: string[] }).__segs = rest;

  if (head === "site") return site(req, res);
  if (head === "collections") return collections(req, res);
  return json(res, 404, { error: "not_found" });
}
