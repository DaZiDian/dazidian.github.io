import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, json, preflight } from "../../_lib/http.js";
import { verify } from "../../_lib/jwt.js";
import { findUser } from "../../_lib/users.js";
import { rows } from "../../_lib/db.js";
import { newSecret, otpauthUrl, groupSecret } from "../../_lib/totp.js";
import { siteConfig } from "../../_lib/config.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });

  const claims = verify(bearer(req));
  if (!claims || claims.scope === "mfa") return json(res, 401, { error: "unauthorized" });
  const user = await findUser(claims.sub);
  if (!user) return json(res, 401, { error: "unauthorized" });
  if (user.totp_enabled) return json(res, 409, { error: "already_enabled" });

  const secret = newSecret();
  await rows("update users set totp_secret = $1 where id = $2", [secret, user.id]);

  const cfg = siteConfig();
  return json(res, 200, {
    secret,
    secret_grouped: groupSecret(secret),
    otpauth: otpauthUrl(user.email, secret, cfg.name, cfg.url + cfg.avatar),
    issuer: cfg.name,
    account: user.email,
  });
}
