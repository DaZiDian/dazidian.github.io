import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, body, json, preflight } from "../../_lib/http.js";
import { verify } from "../../_lib/jwt.js";
import { findUser } from "../../_lib/users.js";
import { rows } from "../../_lib/db.js";
import { verifyTotp, newRecoveryCodes, hashRecovery } from "../../_lib/totp.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });

  const claims = verify(bearer(req));
  if (!claims || claims.scope === "mfa") return json(res, 401, { error: "unauthorized" });
  const user = await findUser(claims.sub);
  if (!user) return json(res, 401, { error: "unauthorized" });
  if (user.totp_enabled) return json(res, 409, { error: "already_enabled" });
  if (!user.totp_secret) return json(res, 400, { error: "setup_required" });

  const { code = "" } = await body<{ code?: string }>(req);
  if (!verifyTotp(user.totp_secret, String(code))) {
    return json(res, 400, { error: "invalid_code" });
  }

  const codes = newRecoveryCodes();
  const hashes = codes.map(hashRecovery);
  await rows(
    "update users set totp_enabled = true, recovery_hashes = $1::jsonb where id = $2",
    [JSON.stringify(hashes), user.id],
  );

  return json(res, 200, { ok: true, enabled: true, recovery_codes: codes });
}
