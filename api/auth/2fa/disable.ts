import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, body, json, preflight } from "../../_lib/http.js";
import { verify } from "../../_lib/jwt.js";
import { findUser } from "../../_lib/users.js";
import { rows } from "../../_lib/db.js";
import { verifyTotp, hashRecovery } from "../../_lib/totp.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });

  const claims = verify(bearer(req));
  if (!claims || claims.scope === "mfa") return json(res, 401, { error: "unauthorized" });
  const user = await findUser(claims.sub);
  if (!user) return json(res, 401, { error: "unauthorized" });
  if (!user.totp_enabled) return json(res, 409, { error: "not_enabled" });

  const { code = "" } = await body<{ code?: string }>(req);
  const raw = String(code).trim();
  const viaTotp = verifyTotp(user.totp_secret, raw);
  const viaRecovery = user.recovery_hashes.includes(hashRecovery(raw));
  if (!viaTotp && !viaRecovery) return json(res, 400, { error: "invalid_code" });

  await rows(
    "update users set totp_enabled = false, totp_secret = '', recovery_hashes = '[]'::jsonb where id = $1",
    [user.id],
  );
  return json(res, 200, { ok: true, enabled: false });
}
