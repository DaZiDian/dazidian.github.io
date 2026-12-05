import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, body, json, preflight } from "../../_lib/http.js";
import { verify, sign } from "../../_lib/jwt.js";
import { findUser, touchLogin, publicUser } from "../../_lib/users.js";
import { rows } from "../../_lib/db.js";
import {
  newSecret,
  otpauthUrl,
  groupSecret,
  verifyTotp,
  newRecoveryCodes,
  hashRecovery,
} from "../../_lib/totp.js";
import { siteConfig } from "../../_lib/config.js";

/** One function serves /api/auth/2fa/status|setup|enable|disable|verify (Hobby: 12 functions max). */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;

  const raw = req.query.action;
  const action = Array.isArray(raw) ? raw[0] : raw || "";

  if (action === "verify") return verifyLogin(req, res);
  if (action === "status") return status(req, res);
  if (action === "setup") return setup(req, res);
  if (action === "enable") return enable(req, res);
  if (action === "disable") return disable(req, res);
  return json(res, 404, { error: "not_found" });
}

async function currentUser(req: VercelRequest) {
  const claims = verify(bearer(req));
  if (!claims || claims.scope === "mfa") return null;
  return findUser(claims.sub);
}

async function status(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });
  const user = await currentUser(req);
  if (!user) return json(res, 401, { error: "unauthorized" });
  return json(res, 200, {
    enabled: user.totp_enabled,
    recovery_left: user.recovery_hashes.length,
    issuer: siteConfig().name,
  });
}

async function setup(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  const user = await currentUser(req);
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

async function enable(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  const user = await currentUser(req);
  if (!user) return json(res, 401, { error: "unauthorized" });
  if (user.totp_enabled) return json(res, 409, { error: "already_enabled" });
  if (!user.totp_secret) return json(res, 400, { error: "setup_required" });

  const { code = "" } = await body<{ code?: string }>(req);
  if (!verifyTotp(user.totp_secret, String(code))) return json(res, 400, { error: "invalid_code" });

  const codes = newRecoveryCodes();
  const hashes = codes.map(hashRecovery);
  await rows(
    "update users set totp_enabled = true, recovery_hashes = $1::jsonb where id = $2",
    [JSON.stringify(hashes), user.id],
  );
  return json(res, 200, { ok: true, enabled: true, recovery_codes: codes });
}

async function disable(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  const user = await currentUser(req);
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

async function verifyLogin(req: VercelRequest, res: VercelResponse) {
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
