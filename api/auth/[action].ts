import crypto from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { bearer, body, json, preflight } from "../_lib/http.js";
import { sign, verify } from "../_lib/jwt.js";
import {
  createUser,
  emailRe,
  findUser,
  hashPassword,
  publicUser,
  touchLogin,
  verifyPassword,
  type User,
} from "../_lib/users.js";
import { query, rows } from "../_lib/db.js";
import { mailConfigured, resetMail, sendMail, verificationMail } from "../_lib/mail.js";
import { siteConfig } from "../_lib/config.js";

/**
 * Every plain auth route lives here so the Hobby plan keeps its 12 functions.
 *
 *   POST /api/auth/register { email, password, name }
 *   POST /api/auth/login    { email, password }
 *   GET  /api/auth/me       (Bearer)
 *   GET  /api/auth/recovery?token=...            confirm an email link
 *   POST /api/auth/recovery { action: forgot|reset|resend }
 *   POST /api/auth/password { current, next }    (Bearer)
 *   PATCH /api/auth/profile { name }             (Bearer)
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  const action = String(req.query.action || "").toLowerCase();
  try {
    switch (action) {
      case "register":
        return await register(req, res);
      case "login":
        return await login(req, res);
      case "me":
        return await me(req, res);
      case "recovery":
        return await recovery(req, res);
      case "password":
        return await password(req, res);
      case "profile":
        return await profile(req, res);
      default:
        return json(res, 404, { error: "not_found" });
    }
  } catch (err) {
    return json(res, 500, { error: "server_error", message: String((err as Error).message) });
  }
}

function session(user: User) {
  return {
    token: sign({ sub: user.email, role: user.role }, 7 * 24 * 3600),
    user: publicUser(user),
  };
}

function isEmergencyOwner(email: string, password: string) {
  const emergency = process.env.AUTH_OWNER_PASSWORD || "";
  if (!emergency || password !== emergency) return false;
  const owners = (process.env.AUTH_OWNER_EMAILS || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return owners.includes(String(email).trim().toLowerCase());
}

async function register(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  const { email = "", name = "", password = "" } = await body<{ email?: string; name?: string; password?: string }>(req);
  const mail = String(email).trim().toLowerCase();
  if (!emailRe.test(mail)) return json(res, 400, { error: "invalid_email" });
  if (String(password).length < 8) return json(res, 400, { error: "weak_password" });
  if (await findUser(mail)) return json(res, 409, { error: "email_taken" });

  const user = await createUser({ email: mail, name: String(name), passwordHash: await hashPassword(String(password)) });
  const token = crypto.randomUUID();
  await rows("update users set verify_token = $1, verify_expiry = now() + interval '24 hours' where id = $2", [token, user.id]);
  const sent = await sendMail(verificationMail(mail, `${siteConfig().url}/api/auth/recovery?token=${token}`));
  return json(res, 201, { ok: true, ...session(user), verified: false, verify_sent: sent });
}

async function login(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  const { email = "", password = "" } = await body<{ email?: string; password?: string }>(req);
  const user = await findUser(String(email).trim());
  let ok = user
    ? await verifyPassword(String(password), user.password_hash)
    : (await verifyPassword(String(password), "scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA==$AAAA"), false);

  // 站长紧急口令：邮件在 AUTH_OWNER_EMAILS 里且密码等于 AUTH_OWNER_PASSWORD 时放行，
  // 并把哈希重建为该口令，避免管理员把自己锁在门外（环境变量未配置时此分支不生效）。
  if (user && !ok && isEmergencyOwner(user.email, String(password))) {
    ok = true;
    await rows("update users set password_hash = $1, role = 'owner' where id = $2", [await hashPassword(String(password)), user.id]);
    user.role = "owner";
    user.password_hash = "";
  }
  if (!user || !ok) return json(res, 401, { error: "invalid_credentials" });

  if (user.password_hash.startsWith("pbkdf2$")) {
    await rows("update users set password_hash = $1 where id = $2", [await hashPassword(String(password)), user.id]);
  }
  if (user.totp_enabled) return json(res, 200, { mfa_required: true, ticket: mfaTicketFor(user) });

  await touchLogin(user.email);
  return json(res, 200, session(user));
}

export async function me(req: VercelRequest, res: VercelResponse) {
  const user = await bearerUser(req);
  if (!user) return json(res, 401, { error: "unauthorized" });
  if (req.method === "GET") return json(res, 200, { user: publicUser(user) });
  return json(res, 405, { error: "method_not_allowed" });
}

async function recovery(req: VercelRequest, res: VercelResponse) {
  if (req.method === "GET") {
    const token = String(req.query.token || "");
    if (!token) return res.redirect(302, `${siteConfig().url}/?verified=0`);

    /* 换绑邮箱：token 形如 eml.<base64url(email)>.<uuid>，确认后才真正改写 email。 */
    if (token.startsWith("eml.")) {
      const [, payload] = token.split(".");
      let next = "";
      try {
        next = Buffer.from(payload || "", "base64url").toString("utf8");
      } catch {
        next = "";
      }
      const holder = await rows<{ id: string; email: string }>(
        "select id, email from users where verify_token = $1 and verify_expiry > now()",
        [token],
      );
      if (!holder[0] || !next || (await findUser(next))) {
        return res.redirect(302, `${siteConfig().url}/?verified=expired`);
      }
      await query(
        "update users set email = $2, verified = true, verify_token = null, verify_expiry = null where id = $1",
        [holder[0].id, next],
      );
      return res.redirect(302, `${siteConfig().url}/?verified=1&email=${encodeURIComponent(next)}`);
    }

    const found = await rows<{ id: string }>("select id from users where verify_token = $1 and verify_expiry > now()", [token]);
    if (!found[0]) return res.redirect(302, `${siteConfig().url}/?verified=expired`);
    await query("update users set verified = true, verify_token = null, verify_expiry = null where id = $1", [found[0].id]);
    return res.redirect(302, `${siteConfig().url}/?verified=1`);
  }
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });

  const b = await body<{ action?: string; email?: string; token?: string; password?: string }>(req);
  switch (String(b.action || "")) {
    case "forgot": {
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
    case "reset": {
      const passwordNext = String(b.password || "");
      if (passwordNext.length < 8) return json(res, 400, { error: "weak_password" });
      const claims = verify(String(b.token || ""));
      if (!claims || claims.scope !== "reset") return json(res, 400, { error: "invalid_token" });
      const user = await findUser(claims.sub);
      if (!user) return json(res, 400, { error: "invalid_token" });
      await query("update users set password_hash = $2 where id = $1", [user.id, await hashPassword(passwordNext)]);
      return json(res, 200, { ok: true });
    }
    case "resend": {
      const user = await bearerUser(req);
      if (!user) return json(res, 401, { error: "unauthorized" });
      if (user.verified) return json(res, 200, { ok: true, sent: false, already: true });
      if (!mailConfigured()) return json(res, 503, { error: "mail_unconfigured" });
      const token = crypto.randomUUID() + crypto.randomBytes(4).toString("hex");
      await query("update users set verify_token = $2, verify_expiry = now() + interval '24 hours' where id = $1", [user.id, token]);
      const sent = await sendMail(verificationMail(user.email, `${siteConfig().url}/api/auth/recovery?token=${token}`));
      return json(res, 200, { ok: true, sent });
    }
    default:
      return json(res, 400, { error: "unknown_action" });
  }
}

async function password(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  const user = await bearerUser(req);
  if (!user) return json(res, 401, { error: "unauthorized" });
  const b = await body<{ current?: string; next?: string }>(req);
  if (!(await verifyPassword(String(b.current || ""), user.password_hash))) {
    return json(res, 400, { error: "wrong_password" });
  }
  const next = String(b.next || "");
  if (next.length < 8) return json(res, 400, { error: "weak_password" });
  await query("update users set password_hash = $2 where id = $1", [user.id, await hashPassword(next)]);
  return json(res, 200, { ok: true });
}

async function profile(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "PATCH" && req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
  const user = await bearerUser(req);
  if (!user) return json(res, 401, { error: "unauthorized" });
  const b = await body<{ name?: string }>(req);
  const name = String(b.name || "").trim().slice(0, 40);
  if (!name) return json(res, 400, { error: "empty_name" });
  await query("update users set name = $2 where id = $1", [user.id, name]);
  return json(res, 200, { ok: true, user: { ...publicUser(user), name } });
}

export async function bearerUser(req: VercelRequest): Promise<User | null> {
  const claims = verify(bearer(req));
  if (!claims || claims.scope === "mfa") return null;
  return findUser(claims.sub);
}

function mfaTicketFor(user: User): string {
  return sign({ sub: user.email, role: user.role, scope: "mfa" }, 300);
}
