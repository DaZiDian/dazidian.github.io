import crypto from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { findUser, newId } from "../_lib/users.js";
import { rows } from "../_lib/db.js";
import { json } from "../_lib/http.js";
import { siteConfig } from "../_lib/config.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });

  const token = String(req.query.token || "");
  if (!token) return res.redirect(302, `${siteConfig().url}/?verified=0`);

  const user = await findUserByToken(token);
  if (!user) return res.redirect(302, `${siteConfig().url}/?verified=expired`);

  await rows(
    "update users set verified = true, verify_token = null, verify_expiry = null where id = $1",
    [user.id],
  );
  return res.redirect(302, `${siteConfig().url}/?verified=1`);
}

async function findUserByToken(token: string) {
  const rowsList = await rows<{ id: string; email: string }>(
    "select id, email from users where verify_token = $1 and verify_expiry > now()",
    [token],
  );
  return rowsList[0] ? { id: rowsList[0].id, email: rowsList[0].email } : null;
}

export function issueToken(): string {
  return crypto.randomUUID() + newId().slice(0, 8);
}

