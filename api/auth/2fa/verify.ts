import type { VercelRequest, VercelResponse } from "@vercel/node";
import { body, json, preflight } from "../../_lib/http.js";
import { verify, sign } from "../../_lib/jwt.js";
import { findUser, touchLogin, publicUser } from "../../_lib/users.js";
import { rows } from "../../_lib/db.js";
import { verifyTotp, hashRecovery } from "../../_lib/totp.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });

  const { ticket = "", code = "" } = await body<{ ticket?: string; code?: string }>(req);
  const claims = verify(String(ticket));
  if (!claims || claims.scope !== "mfa") return json(res, 401, { error: "invalid_ticket" });

  const user = await findUser(claims.sub);
  if (!user || !user.totp_enabled) return json(res, 401, { error: "invalid_ticket" });

  const raw = String(code).trim();
  const viaTotp = verifyTotp(user.totp_secret, raw);
  const recoveryHash = hashRecovery(raw);
  const viaRecovery = user.recovery_hashes.includes(recoveryHash);

  if (!viaTotp && !viaRecovery) return json(res, 400, { error: "invalid_code" });

  if (viaRecovery) {
    const left = user.recovery_hashes.filter((h) => h !== recoveryHash);
    await rows("update users set recovery_hashes = $1::jsonb where id = $2", [
      JSON.stringify(left),
      user.id,
    ]);
  }

  await touchLogin(user.email);
  return json(res, 200, {
    token: sign({ sub: user.email, role: user.role }, 7 * 24 * 3600),
    user: publicUser(user),
  });
}
