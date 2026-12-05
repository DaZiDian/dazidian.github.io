import { siteConfig } from "./config.js";

export type Provider = "github" | "microsoft" | "google";

export type ProviderConf = {
  id: Provider;
  clientId: string;
  clientSecret: string;
  authorize: string;
  scope: string;
  tenant?: string;
};

export function providerConf(provider: string): ProviderConf | null {
  const env = process.env;
  if (provider === "github" && env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    return {
      id: "github",
      clientId: env.GITHUB_CLIENT_ID,
      clientSecret: env.GITHUB_CLIENT_SECRET,
      authorize: "https://github.com/login/oauth/authorize",
      scope: "read:user user:email",
    };
  }
  if (provider === "microsoft" && env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET) {
    const tenant = env.MICROSOFT_TENANT || "consumers";
    return {
      id: "microsoft",
      clientId: env.MICROSOFT_CLIENT_ID,
      clientSecret: env.MICROSOFT_CLIENT_SECRET,
      authorize: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
      scope: "openid profile email User.Read",
      tenant,
    };
  }
  if (provider === "google" && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    return {
      id: "google",
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      authorize: "https://accounts.google.com/o/oauth2/v2/auth",
      scope: "openid email profile",
    };
  }
  return null;
}

export function redirectUri(provider: string): string {
  return `${siteConfig().url}/api/auth/oauth/${provider}/callback`;
}

export function authorizeUrl(conf: ProviderConf, state: string): string {
  const params = new URLSearchParams({
    client_id: conf.clientId,
    redirect_uri: redirectUri(conf.id),
    scope: conf.scope,
    state,
    response_type: "code",
  });
  if (conf.id === "microsoft") params.set("response_mode", "query");
  if (conf.id === "google") {
    params.set("access_type", "online");
    params.set("prompt", "select_account");
  }
  return `${conf.authorize}?${params.toString()}`;
}

export type Identity = { email: string; name: string; subject: string };

async function postForm(url: string, form: Record<string, string>): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(form).toString(),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`oauth_token_bad_response:${res.status}:${text.slice(0, 120)}`);
  }
}

export async function exchange(conf: ProviderConf, code: string): Promise<Identity> {
  const redirect = redirectUri(conf.id);

  if (conf.id === "github") {
    const tok = await postForm("https://github.com/login/oauth/access_token", {
      client_id: conf.clientId,
      client_secret: conf.clientSecret,
      code,
      redirect_uri: redirect,
    });
    if (!tok.access_token) throw new Error("oauth_exchange_failed");
    const headers = { authorization: `Bearer ${tok.access_token}`, accept: "application/vnd.github+json" };
    const me = await (await fetch("https://api.github.com/user", { headers })).json();
    let email: string = me.email || "";
    if (!email) {
      const list = (await (await fetch("https://api.github.com/user/emails", { headers })).json()) as any[];
      const primary = list.find((e) => e.primary && e.verified) || list.find((e) => e.verified);
      email = primary?.email || "";
    }
    if (!email) throw new Error("oauth_no_email");
    return { email, name: me.name || me.login || email.split("@")[0], subject: String(me.id) };
  }

  if (conf.id === "microsoft") {
    const tok = await postForm(
      `https://login.microsoftonline.com/${conf.tenant}/oauth2/v2.0/token`,
      {
        client_id: conf.clientId,
        client_secret: conf.clientSecret,
        code,
        redirect_uri: redirect,
        grant_type: "authorization_code",
      },
    );
    if (!tok.access_token) throw new Error("oauth_exchange_failed");
    const me = await (
      await fetch("https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName", {
        headers: { authorization: `Bearer ${tok.access_token}` },
      })
    ).json();
    const email = me.mail || me.userPrincipalName || "";
    if (!email) throw new Error("oauth_no_email");
    return { email, name: me.displayName || email.split("@")[0], subject: String(me.id) };
  }

  const tok = await postForm("https://oauth2.googleapis.com/token", {
    client_id: conf.clientId,
    client_secret: conf.clientSecret,
    code,
    redirect_uri: redirect,
    grant_type: "authorization_code",
  });
  if (!tok.access_token) throw new Error("oauth_exchange_failed");
  const me = await (
    await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${tok.access_token}` },
    })
  ).json();
  if (!me.email || me.email_verified === false) throw new Error("oauth_no_email");
  return { email: me.email, name: me.name || me.email.split("@")[0], subject: String(me.sub) };
}
