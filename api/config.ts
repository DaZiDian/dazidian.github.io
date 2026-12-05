import type { VercelRequest, VercelResponse } from "@vercel/node";
import { json, preflight } from "./_lib/http.js";
import { siteConfig } from "./_lib/config.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });
  return json(res, 200, siteConfig());
}
