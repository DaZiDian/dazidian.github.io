import type { VercelRequest, VercelResponse } from "@vercel/node";
import { preflight } from "../_lib/http.js";
import site from "../_lib/site.js";
import collections from "../_lib/collections.js";

/**
 * Depth-1 content routes: /api/site/<a>
 * vercel.json rewrites /api/go/site/* and /api/go/collections/* onto this tree.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  const q = req.query as Record<string, unknown>;
  const segs = [q.a].filter(Boolean).map(String);
  const injected = req as VercelRequest & { __segs?: string[] };
  if (segs[0] === "collections") {
    injected.__segs = segs.slice(1);
    return collections(req, res);
  }
  injected.__segs = segs;
  return site(req, res);
}
