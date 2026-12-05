import crypto from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { body, json, preflight } from "../../_lib/http.js";
import { findUser, emailRe, verifyPassword } from "../../_lib/users.js";
import { query } from "../../_lib/db.js";
import { mailConfigured, sendMail, verificationMail } from "../../_lib/mail.js";
import { siteConfig } from "../../_lib/config.js";
import { bearerUser } from "../[action].js";

/**
 *   POST /api/auth/email/resend { email? }          resend the verification mail
 *   POST /api/auth/email/change { email, password } move the account to a new address
 *
 * 换绑采用「先验证后生效」：待验证地址编码进 verify_token（`eml.<base64url>` 前缀），
 * 用户点开邮件链接后 /api/auth/recovery 才会真正改写 email 列，避免加列迁移。
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  const action = String(req.query.action || "").toLowerCase();
  try {
    if (action === "resend") return await resend(req, res);
    if (action === "change") return await change(req, res);
    return json(res, 404, { error: "not_found" });
  } catch (err) {
    return json(res, 500, { error: "server_error", message: String((err as Error).message) });
  }
}

async function issueVerification(userId: string, email: string): Promise<boolean> {
  const token = crypto.randomUUID() + crypto.randomBytes(4).toString("hex");
  await query("update users set verify_token = $2, verify_expiry = now() + interval '24 hours' where id = $1", [userId, token]);
  if (!mailConfigured()) return false;
  return sendMail(verificationMail(email, `${siteConfig().url}/api/auth/recovery?token=${token}`));
}

async function resend(req: VercelRequest, res: VercelResponse) {
  const b = await body<{ email?: string }>(req);
  const signedIn = await bearerUser(req);
  const email = String(b.email || signedIn?.email || "").trim().toLowerCase();
  const user = email ? await findUser(email) : null;
  // 不暴露账号是否存在：无论结果如何都回 ok。
  if (!user || user.verified) return json(res, 200, { ok: true, sent: false });
  const sent = await issueVerification(user.id, user.email);
  return json(res, 200, { ok: true, sent, to: user.email });
}

async function change(req: VercelRequest, res: VercelResponse) {
  const user = await bearerUser(req);
  if (!user) return json(res, 401, { error: "unauthorized" });
  const b = await body<{ email?: string; password?: string }>(req);
  const next = String(b.email || "").trim().toLowerCase();
  if (!emailRe.test(next)) return json(res, 400, { error: "invalid_email" });
  if (!(await verifyPassword(String(b.password || ""), user.password_hash))) {
    return json(res, 400, { error: "wrong_password" });
  }
  if (await findUser(next)) return json(res, 409, { error: "email_taken" });

  const token = `eml.${Buffer.from(next, "utf8").toString("base64url")}.${crypto.randomUUID()}`;
  await query(
    "update users set verify_token = $2, verify_expiry = now() + interval '24 hours' where id = $1",
    [user.id, token],
  );
  const sent = mailConfigured()
    ? await sendMail(verificationMail(next, `${siteConfig().url}/api/auth/recovery?token=${encodeURIComponent(token)}`))
    : false;
  return json(res, 200, { ok: true, sent, to: next });
}
