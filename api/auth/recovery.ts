import crypto from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, body, json, preflight } from "../_lib/http.js";
import { sign, verify } from "../_lib/jwt.js";
import { findUser, hashPassword } from "../_lib/users.js";
import { query, rows } from "../_lib/db.js";
import { mailConfigured, resetMail, sendMail, verificationMail } from "../_lib/mail.js";
import { siteConfig } from "../_lib/config.js";

/**
 * Account recovery, kept in one function to stay inside the Hobby 12-function limit.
 *
 *   GET  /api/auth/recovery?token=...          confirm an email address (mail link)
 *   POST /api/auth/recovery { action:"forgot", email }
 *   POST /api/auth/recovery { action:"reset", token, password }
 *   POST /api/auth/recovery { action:"resend" }  (Bearer required)
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  if (req.method === "GET") return confirmEmail(req, res);
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });

  const b = await body<{ action?: string; email?: string; token?: string; password?: string }>(req);
  switch (String(b.action || "")) {
    case "forgot":
      return forgot(req, res, b);
    case "reset":
      return reset(res, b);
    case "resend":
      return resend(req, res);
    default:
      return json(res, 400, { error: "unknown_action" });
  }
}

async function confirmEmail(req: VercelRequest, res: VercelResponse) {
  const token = String(req.query.token || "");
  if (!token) return res.redirect(302, `${siteConfig().url}/?verified=0`);

  const found = await rows<{ id: string }>(
    "select id from users where verify_token = $1 and verify_expiry > now()",
    [token],
  );
  if (!found[0]) return res.redirect(302, `${siteConfig().url}/?verified=expired`);

  await query(
    "update users set verified = true, verify_token = null, verify_expiry = null where id = $1",
    [found[0].id],
  );
  return res.redirect(302, `${siteConfig().url}/?verified=1`);
}

async function forgot(
  _req: VercelRequest,
  res: VercelResponse,
  b: { email?: string },
) {
  const email = String(b.email || "").trim().toLowerCase();
  if (!email) return json(res, 400, { error: "email_required" });

  const user = await findUser(email);
  if (!user) return json(res, 200, { ok: true, sent: false });

  const token = sign({ sub: user.email, role: user.role, scope: "reset" }, 1800);
  const link = `${siteConfig().url}/#/account?reset=${encodeURIComponent(token)}`;
  const sent = mailConfigured() ? await sendMail(resetMail(user.email, link)) : false;
  if (!sent) console.warn("[recovery] mail not configured, reset link:", link);
  return json(res, 200, { ok: true, sent });
}

async function reset(res: VercelResponse, b: { token?: string; password?: string }) {
  const password = String(b.password || "");
  if (password.length < 8) return json(res, 400, { error: "weak_password" });

  const claims = verify(String(b.token || ""));
  if (!claims || claims.scope !== "reset") return json(res, 400, { error: "invalid_token" });

  const user = await findUser(claims.sub);
  if (!user) return json(res, 400, { error: "invalid_token" });

  await query("update users set password_hash = $2 where id = $1", [
    user.id,
    await hashPassword(password),
  ]);
  return json(res, 200, { ok: true });
}

async function resend(req: VercelRequest, res: VercelResponse) {
  const claims = verify(bearer(req));
  if (!claims || claims.scope === "mfa") return json(res, 401, { error: "unauthorized" });

  const user = await findUser(claims.sub);
  if (!user) return json(res, 401, { error: "unauthorized" });
  if (user.verified) return json(res, 200, { ok: true, sent: false, already: true });
  if (!mailConfigured()) return json(res, 503, { error: "mail_unconfigured" });

  const token = crypto.randomUUID() + crypto.randomBytes(4).toString("hex");
  await query(
    "update users set verify_token = $2, verify_expiry = now() + interval '24 hours' where id = $1",
    [user.id, token],
  );
  const link = `${siteConfig().url}/api/auth/recovery?token=${encodeURIComponent(token)}`;
  const sent = await sendMail(verificationMail(user.email, link));
  return json(res, 200, { ok: true, sent });
}
