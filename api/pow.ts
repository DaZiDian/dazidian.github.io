import type { VercelRequest, VercelResponse } from "@vercel/node";
import { clientIP, json, preflight } from "./_lib/http.js";
import { issueChallenge } from "./_lib/pow.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  return json(res, 200, issueChallenge(clientIP(req)));
}
