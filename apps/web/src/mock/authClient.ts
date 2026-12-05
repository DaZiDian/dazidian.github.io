// User-system client. The site now talks to the Go authentication service by
// default; the prototype's password-less demo rule remains available by setting
// localStorage `v2_auth_mode = "demo"` (or VITE_AUTH_MODE=demo) for offline work.
//
// Live contract (services/api-go/auth.go):
//   POST /api/go/auth/register { email, password, name }      -> 201 { token, email, role, name }
//   POST /api/go/auth/login    { email, password }            -> 200 { token, email, role, name, verified }
//   GET  /api/go/auth/me       Authorization: Bearer <token>  -> 200 { id, email, role, name, verified, ... }
//   POST /api/go/auth/forgot   { email }                      -> 200 { ok: true }  (never discloses existence)
//
// OAuth (reserved, not implemented on either side yet):
//   GET /api/go/auth/oauth/{provider}/start     provider: github|microsoft|google|qq
//   GET /api/go/auth/oauth/{provider}/callback  -> redirect back with ?token=...

export type AuthMode = "demo" | "api";

export type AuthRecord = {
  email: string;
  role: "owner" | "user";
  name?: string;
  verified?: boolean;
  token?: string;
  at: number;
};

export const AUTH_KEY = "v2_auth";
export const AUTH_MODE_KEY = "v2_auth_mode";
export const OWNER_EMAILS = ["dazidian@vip.qq.com", "dz1d07@outlook.com"];

export class AuthError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function authMode(): AuthMode {
  try {
    const flag = localStorage.getItem(AUTH_MODE_KEY);
    if (flag === "api" || flag === "demo") return flag;
  } catch {
    /* private mode */
  }
  const buildFlag = (import.meta as { env?: Record<string, string> }).env?.VITE_AUTH_MODE;
  return buildFlag === "demo" ? "demo" : "api";
}

export function setAuthMode(mode: AuthMode) {
  try {
    localStorage.setItem(AUTH_MODE_KEY, mode);
  } catch {
    /* private mode */
  }
}

export function readAuth(): AuthRecord | null {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    return raw ? (JSON.parse(raw) as AuthRecord) : null;
  } catch {
    return null;
  }
}

export function writeAuth(record: AuthRecord | null) {
  try {
    if (record) localStorage.setItem(AUTH_KEY, JSON.stringify(record));
    else localStorage.removeItem(AUTH_KEY);
  } catch {
    /* private mode */
  }
}

type ApiPayload = {
  email?: string;
  role?: string;
  name?: string;
  token?: string;
  verified?: boolean;
  mfa_required?: boolean;
  ticket?: string;
};

export type TwoFAStatus = { enabled: boolean; recovery_left: number; issuer: string };
export type TwoFASetup = { secret: string; otpauth: string; issuer: string; account: string };
export type TwoFAEnabled = { ok: boolean; recovery_codes: string[]; message?: string };

export type SignInResult =
  | { kind: "session"; record: AuthRecord }
  | { kind: "mfa"; ticket: string; email: string };

async function post<T>(url: string, body: unknown, token?: string): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    let code = `http_${response.status}`;
    let message = "请求失败，请稍后再试";
    try {
      const data = (await response.json()) as { error?: string; message?: string };
      if (data.error) code = data.error;
      if (data.message) message = data.message;
    } catch {
      /* non-JSON error body */
    }
    throw new AuthError(response.status, code, message);
  }
  return (await response.json()) as T;
}

function toRecord(payload: ApiPayload, fallbackEmail: string): AuthRecord {
  /* The server answers with `{ token, user: {...} }`; older shape was flat. */
  const data = ((payload as { user?: ApiPayload }).user || payload) as ApiPayload;
  const clean = String(data.email || fallbackEmail).trim().toLowerCase();
  return {
    email: clean,
    role: data.role === "owner" ? "owner" : "user",
    name: data.name,
    verified: data.verified,
    token: (payload.token || data.token) as string | undefined,
    at: Date.now(),
  };
}

/** Demo sign-in: the prototype's rule, kept only for offline walkthroughs. */
export function demoSignIn(email: string): AuthRecord {
  const clean = email.trim().toLowerCase();
  return {
    email: clean,
    role: OWNER_EMAILS.includes(clean) ? "owner" : "user",
    at: Date.now(),
  };
}

export async function apiSignIn(email: string, password: string): Promise<SignInResult> {
  const payload = await post<ApiPayload>("/api/go/auth/login", { email, password });
  if (payload.mfa_required && payload.ticket) {
    return { kind: "mfa", ticket: payload.ticket, email: payload.email || email };
  }
  return { kind: "session", record: toRecord(payload, email) };
}

export async function apiRegister(email: string, password: string, name: string): Promise<AuthRecord> {
  const payload = await post<ApiPayload>("/api/go/auth/register", { email, password, name });
  return toRecord(payload, email);
}

export async function apiResendVerify(email: string): Promise<{ ok: boolean; sent?: boolean }> {
  return post<{ ok: boolean; sent?: boolean }>("/api/go/auth/email/resend", { email });
}

export async function apiForgot(email: string): Promise<{ ok: boolean; message?: string }> {
  return post<{ ok: boolean; message?: string }>("/api/go/auth/recovery", { action: "forgot", email });
}

/** Re-validate a stored token; returns null when the session is gone. */
export async function apiMe(token: string): Promise<{ email: string; role: string; name?: string } | null> {
  try {
    const response = await fetch("/api/go/auth/me", {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      email?: string;
      role?: string;
      name?: string;
      user?: { email?: string; role?: string; name?: string };
    };
    const me = payload.user || payload;
    if (!me.email) return null;
    return { email: me.email, role: me.role || "user", name: me.name };
  } catch {
    return null;
  }
}

function authHeaders(token?: string): Record<string, string> {
  return token ? { authorization: `Bearer ${token}` } : {};
}

async function getJson<T>(url: string, token?: string): Promise<T> {
  const response = await fetch(url, { headers: authHeaders(token) });
  if (!response.ok) {
    let code = `http_${response.status}`;
    let message = "请求失败，请稍后再试";
    try {
      const data = (await response.json()) as { error?: string; message?: string };
      if (data.error) code = data.error;
      if (data.message) message = data.message;
    } catch {
      /* ignore */
    }
    throw new AuthError(response.status, code, message);
  }
  return (await response.json()) as T;
}

export async function apiTwoFAStatus(token: string): Promise<TwoFAStatus> {
  return getJson<TwoFAStatus>("/api/go/auth/2fa/status", token);
}

export async function apiTwoFASetup(token: string): Promise<TwoFASetup> {
  return post<TwoFASetup>("/api/go/auth/2fa/setup", {}, token);
}

export async function apiTwoFAEnable(token: string, code: string): Promise<TwoFAEnabled> {
  return post<TwoFAEnabled>("/api/go/auth/2fa/enable", { code }, token);
}

export async function apiTwoFADisable(token: string, code: string): Promise<{ ok: boolean }> {
  return post<{ ok: boolean }>("/api/go/auth/2fa/disable", { code }, token);
}

/** Exchange the short-lived MFA ticket + code for a real session. */
export async function apiTwoFAVerify(ticket: string, code: string): Promise<AuthRecord> {
  const payload = await post<ApiPayload>("/api/go/auth/2fa/verify", { ticket, code });
  return toRecord(payload, payload.email || "");
}
