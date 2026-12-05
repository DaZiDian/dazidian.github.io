import type { VercelRequest, VercelResponse } from "@vercel/node";
import { json, preflight } from "./_lib/http.js";
import { rows } from "./_lib/db.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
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
