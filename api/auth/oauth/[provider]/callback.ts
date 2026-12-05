import type { VercelRequest, VercelResponse } from "@vercel/node";
import { providerConf, exchange } from "../../../_lib/oauth.js";
import { siteConfig } from "../../../_lib/config.js";
import { findUser, createUser } from "../../../_lib/users.js";
import { rows } from "../../../_lib/db.js";
import { sign } from "../../../_lib/jwt.js";

function redirect(res: VercelResponse, query: string) {
  return res.redirect(302, `${siteConfig().url}/?${query}`);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const provider = String(req.query.provider || "");
  const conf = providerConf(provider);
  if (!conf) return redirect(res, "oauth=error&reason=not_configured");

  const code = String(req.query.code || "");
  const state = String(req.query.state || "");
  const cookie = String(req.headers.cookie || "");
  const match = cookie.match(/(?:^|;\s*)v2_oauth_state=([^;]+)/);
  if (!code || !state || !match || match[1] !== state) {
    return redirect(res, "oauth=error&reason=state_mismatch");
  }
  if (req.query.error) {
    return redirect(res, `oauth=error&reason=${encodeURIComponent(String(req.query.error))}`);
  }

  let identity;
  try {
    identity = await exchange(conf, code);
  } catch (err) {
    console.error("[oauth] exchange failed", provider, err);
    return redirect(res, "oauth=error&reason=exchange_failed");
  }

  const email = identity.email.toLowerCase();

  // One provider identity may only ever map to a single account.
  const bound = await rows<{ user_email: string }>(
    "select user_email from oauth_accounts where provider = $1 and subject = $2",
    [conf.id, identity.subject],
  );
  if (bound[0] && bound[0].user_email !== email) {
    return redirect(res, "oauth=error&reason=identity_bound");
  }

  const sameProvider = await rows<{ subject: string }>(
    "select subject from oauth_accounts where provider = $1 and lower(user_email) = $2",
    [conf.id, email],
  );
  if (sameProvider[0] && sameProvider[0].subject !== identity.subject) {
    return redirect(res, "oauth=error&reason=provider_bound");
  }

  let user = await findUser(email);
  if (!user) {
    user = await createUser({
      email,
      name: identity.name,
      passwordHash: "",
      verified: true,
    });
  }

  await rows(
    `insert into oauth_accounts (provider, subject, user_email) values ($1, $2, $3)
     on conflict (provider, subject) do update set user_email = excluded.user_email`,
    [conf.id, identity.subject, user.email],
  );
  await rows("update users set last_login_at = now() where id = $1", [user.id]);

  const token = sign({ sub: user.email, role: user.role }, 7 * 24 * 3600);
  return redirect(res, `oauth=${conf.id}&token=${encodeURIComponent(token)}`);
}

