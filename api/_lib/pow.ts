import crypto from "node:crypto";
import { rows } from "./db.js";

export type PowChallenge = {
  challenge: string;
  difficulty: number;
  expires_at: number;
  sig: string;
};

export type PowProof = {
  challenge: string;
  nonce: number;
  difficulty: number;
  expires_at: number;
  sig: string;
};

function secret(): string {
  return process.env.AUTH_SECRET || "dev-secret-change-me-please-1234";
}

function sign(challenge: string, difficulty: number, expires: number): string {
  return crypto
    .createHmac("sha256", secret())
    .update(`${challenge}:${difficulty}:${expires}`)
    .digest("hex");
}

export function issueChallenge(ip: string): PowChallenge {
  const base = Number(process.env.POW_DIFFICULTY || 14);
  const challenge = crypto.randomBytes(16).toString("hex");
  const difficulty = Math.max(8, Math.min(28, base));
  const expires_at = Math.floor(Date.now() / 1000) + 600;
  return { challenge, difficulty, expires_at, sig: sign(challenge, difficulty, expires_at) };
}

function leadingZeroBits(buf: Buffer): number {
  let bits = 0;
  for (const byte of buf) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    for (let i = 7; i >= 0; i--) {
      if ((byte >> i) & 1) return bits;
      bits++;
    }
  }
  return bits;
}

export type PowResult = "ok" | "pow_required" | "pow_replayed" | "pow_invalid";

export async function verifyPow(proof: PowProof | undefined): Promise<PowResult> {
  if (!proof || !proof.challenge || proof.nonce === undefined) return "pow_required";
  if (Math.floor(Date.now() / 1000) > proof.expires_at) return "pow_invalid";
  if (sign(proof.challenge, proof.difficulty, proof.expires_at) !== proof.sig) return "pow_invalid";
  if (proof.difficulty < 8 || proof.difficulty > 28) return "pow_invalid";

  const digest = crypto
    .createHash("sha256")
    .update(`${proof.challenge}:${proof.nonce}`)
    .digest();
  if (leadingZeroBits(digest) < proof.difficulty) return "pow_invalid";

  const inserted = await rows(
    "insert into pow_used (challenge) values ($1) on conflict do nothing returning challenge",
    [proof.challenge],
  );
  if (!inserted.length) return "pow_replayed";
  return "ok";
}

export function powStatus(result: PowResult): number {
  return result === "ok" ? 200 : result === "pow_replayed" ? 429 : result === "pow_required" ? 428 : 400;
}
