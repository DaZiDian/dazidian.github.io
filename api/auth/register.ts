import crypto from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { body, json, preflight } from "../_lib/http.js";
import { emailRe, createUser, findUser, hashPassword } from "../_lib/users.js";
import { rows } from "../_lib/db.js";
import { sendMail, verificationMail } from "../_lib/mail.js";
import { siteConfig } from "../_lib/config.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });

  const { email = "", name = "", password = "" } = await body<{
    email?: string;
    name?: string;
    password?: string;
  }>(req);

  const mail = String(email).trim().toLowerCase();
  if (!emailRe.test(mail)) return json(res, 400, { error: "invalid_email" });
  if (String(password).length < 8) return json(res, 400, { error: "weak_password" });
  if (await findUser(mail)) return json(res, 409, { error: "email_taken" });

  const hash = await hashPassword(String(password));
  const user = await createUser({ email: mail, name: String(name), passwordHash: hash });

  const token = crypto.randomUUID();
  await rows(
    "update users set verify_token = $1, verify_expiry = now() + interval '24 hours' where id = $2",
    [token, user.id],
  );

  const link = `${siteConfig().url}/api/auth/recovery?token=${token}`;
  const sent = await sendMail(verificationMail(mail, link));

  return json(res, 201, {
    ok: true,
    email: user.email,
    role: user.role,
    verified: false,
    verify_sent: sent,
  });
}
