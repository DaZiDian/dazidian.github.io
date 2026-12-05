import type { VercelRequest, VercelResponse } from "@vercel/node";
import { json, preflight } from "../_lib/http.js";
import { rows } from "../_lib/db.js";
import { siteConfig } from "../_lib/config.js";

/**
 * Small meta endpoints, grouped in one function to stay inside the Hobby
 * plan's 12-function budget.
 *
 *   /api/health  -> /api/meta/health
 *   /api/config  -> /api/meta/config
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  const action = String((req.query as Record<string, unknown>).action || "");

  if (action === "health") {
    let dbOk = false;
    let dbError = "";
    try {
      await rows("select 1 as ok");
      dbOk = true;
    } catch (err) {
      dbError = err instanceof Error ? err.message : String(err);
    }
    return json(res, 200, {
      ok: true,
      service: "dazidian-vercel",
      version: process.env.SITE_VERSION || "2.0.0",
      db: dbOk,
      db_error: dbError,
    });
  }

  if (action === "config") {
    if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });
    return json(res, 200, siteConfig());
  }

  return json(res, 404, { error: "not_found" });
}
