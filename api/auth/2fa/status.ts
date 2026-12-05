import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, json, preflight } from "../../_lib/http.js";
import { verify } from "../../_lib/jwt.js";
import { findUser } from "../../_lib/users.js";
import { siteConfig } from "../../_lib/config.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });

  const claims = verify(bearer(req));
  if (!claims || claims.scope === "mfa") return json(res, 401, { error: "unauthorized" });
  const user = await findUser(claims.sub);
  if (!user) return json(res, 401, { error: "unauthorized" });

  return json(res, 200, {
    enabled: user.totp_enabled,
    recovery_left: user.recovery_hashes.length,
    issuer: siteConfig().name,
  });
}
