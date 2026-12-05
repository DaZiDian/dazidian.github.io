import type { VercelRequest, VercelResponse } from "@vercel/node";
import { json, preflight, bearer } from "../_lib/http.js";
import { verify } from "../_lib/jwt.js";
import { findUser, publicUser } from "../_lib/users.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });

  const claims = verify(bearer(req));
  if (!claims || claims.scope === "mfa") return json(res, 401, { error: "unauthorized" });

  const user = await findUser(claims.sub);
  if (!user) return json(res, 401, { error: "unauthorized" });
  return json(res, 200, { user: publicUser(user) });
}
