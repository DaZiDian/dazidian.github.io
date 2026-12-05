import type { VercelRequest, VercelResponse } from "@vercel/node";
import { body, json, preflight } from "../_lib/http.js";
import { findUser, touchLogin, verifyPassword, hashPassword, publicUser } from "../_lib/users.js";
import { sign, mfaTicket } from "../_lib/jwt.js";
import { rows } from "../_lib/db.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (preflight(req, res)) return;
  if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });

  const { email = "", password = "" } = await body<{ email?: string; password?: string }>(req);
  const user = await findUser(String(email).trim());
  // Run a dummy hash when the user is missing so timing stays flat.
  const ok = user
    ? await verifyPassword(String(password), user.password_hash)
    : (await verifyPassword(String(password), "scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA==$AAAA"), false);

  if (!user || !ok) return json(res, 401, { error: "invalid_credentials" });

  // Transparently upgrade hashes migrated from the Go backend (PBKDF2 -> scrypt).
  if (user.password_hash.startsWith("pbkdf2$")) {
    await rows("update users set password_hash = $1 where id = $2", [
      await hashPassword(String(password)),
      user.id,
    ]);
  }

  if (user.totp_enabled) {
    return json(res, 200, { mfa_required: true, ticket: mfaTicket(user.email, user.role) });
  }

  await touchLogin(user.email);
  return json(res, 200, {
    token: sign({ sub: user.email, role: user.role }, 7 * 24 * 3600),
    user: publicUser(user),
  });
}

