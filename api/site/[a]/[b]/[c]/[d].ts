import type { VercelRequest, VercelResponse } from "@vercel/node";
import { preflight } from "../../../../../_lib/http.js";
import site from "../../../../../../_lib/site.js";

/** Depth-4 content routes: /api/site/<a>/<b>/<c>/<d> (playlist songs). */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  const q = req.query as Record<string, unknown>;
  const segs = [q.a, q.b, q.c, q.d].filter(Boolean).map(String);
  const injected = req as VercelRequest & { __segs?: string[] };
  injected.__segs = segs;
  return site(req, res);
}
