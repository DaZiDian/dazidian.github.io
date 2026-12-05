import crypto from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { providerConf, authorizeUrl } from "../../../_lib/oauth.js";
import { siteConfig } from "../../../_lib/config.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const provider = String(req.query.provider || "");
  const conf = providerConf(provider);
  if (!conf) {
    return res.redirect(302, `${siteConfig().url}/?oauth=error&reason=not_configured`);
  }

  const state = crypto.randomBytes(16).toString("hex");
  const secure = siteConfig().url.startsWith("https");
  res.setHeader(
    "set-cookie",
    `v2_oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure ? "; Secure" : ""}`,
  );

  return res.redirect(302, authorizeUrl(conf, state));
}
