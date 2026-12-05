// Lightweight proof-of-work solver for public write endpoints.
// The gate is intentionally cheap for humans (~10-40k hashes) and expensive
// for scripted floods, because the server escalates difficulty per IP.

type Challenge = { challenge: string; difficulty: number; expires_at: number; sig: string };
export type Proof = { challenge: string; nonce: string; sig: string; difficulty: number; expires_at: number };

const AUTH_KEY = "v2_auth";

function hasSession(): boolean {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return false;
    const rec = JSON.parse(raw);
    return Boolean(rec && rec.token);
  } catch {
    return false;
  }
}

function leadingZeroBits(bytes: Uint8Array): number {
  let n = 0;
  for (const b of bytes) {
    if (b === 0) {
      n += 8;
      continue;
    }
    n += Math.clz32(b) - 24;
    break;
  }
  return n;
}

async function fetchChallenge(): Promise<Challenge> {
  const res = await fetch("/api/go/site/pow", { method: "POST", headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error("pow_unavailable");
  return (await res.json()) as Challenge;
}

/** Solve a fresh challenge. Throws on timeout (~20s). */
export async function solvePow(): Promise<Proof> {
  const c = await fetchChallenge();
  const enc = new TextEncoder();
  const started = performance.now();
  let nonce = 0;
  for (;;) {
    const data = enc.encode(c.challenge + ":" + nonce);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
    if (leadingZeroBits(digest) >= c.difficulty) {
      return {
        challenge: c.challenge,
        nonce: String(nonce),
        sig: c.sig,
        difficulty: c.difficulty,
        expires_at: c.expires_at,
      };
    }
    nonce += 1;
    if ((nonce & 2047) === 0) await new Promise((r) => setTimeout(r, 0));
    if (performance.now() - started > 20000) throw new Error("pow_timeout");
  }
}

/** Returns a proof for anonymous writes, or null for logged-in users. */
export async function powForWrite(): Promise<Proof | null> {
  if (hasSession()) return null;
  try {
    return await solvePow();
  } catch {
    return null;
  }
}
