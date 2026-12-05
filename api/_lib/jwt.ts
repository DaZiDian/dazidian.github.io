import crypto from "node:crypto";

const b64url = (buf: Buffer | string): string =>
  Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const fromB64url = (s: string): Buffer =>
  Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

export type Claims = {
  sub: string;
  role: string;
  scope?: "mfa" | "reset";
  exp: number;
};

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 16) throw new Error("AUTH_SECRET missing or too short");
  return s;
}

export function sign(payload: Omit<Claims, "exp">, ttlSeconds: number): string {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const claims: Claims = { ...payload, exp };
  const bodyPart = b64url(JSON.stringify(claims));
  const data = `${header}.${bodyPart}`;
  const sig = b64url(crypto.createHmac("sha256", secret()).update(data).digest());
  return `${data}.${sig}`;
}

export function verify(token: string): Claims | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, bodyPart, sig] = parts;
  const expected = b64url(
    crypto.createHmac("sha256", secret()).update(`${header}.${bodyPart}`).digest(),
  );
  if (
    sig.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  ) {
    return null;
  }
  try {
    const claims = JSON.parse(fromB64url(bodyPart).toString("utf8")) as Claims;
    if (!claims.exp || claims.exp * 1000 < Date.now()) return null;
    return claims;
  } catch {
    return null;
  }
}

/** Short-lived ticket used between password check and TOTP check. */
export function mfaTicket(email: string, role: string): string {
  return sign({ sub: email, role, scope: "mfa" }, 300);
}
