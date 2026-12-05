import crypto from "node:crypto";
import { one, rows } from "./db.js";
import { ownerEmails } from "./config.js";

export type User = {
  id: string;
  email: string;
  name: string;
  role: string;
  password_hash: string;
  verified: boolean;
  totp_secret: string;
  totp_enabled: boolean;
  recovery_hashes: string[];
  created_at: string;
  last_login_at: string | null;
};

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 32;

export function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, KEYLEN, { N, r: R, p: P }, (err, key) => {
      if (err) return reject(err);
      resolve(`scrypt$${N}$${salt.toString("base64")}$${key.toString("base64")}`);
    });
  });
}

export function verifyPassword(password: string, stored: string): Promise<boolean> {
  // Legacy hashes migrated from the Go backend: pbkdf2$sha256$<iter>$<b64salt>$<b64key>
  if (stored.startsWith("pbkdf2$")) {
    const [, , iterRaw, saltB64, keyB64] = stored.split("$");
    const iter = Number(iterRaw) || 210000;
    if (!saltB64 || !keyB64) return Promise.resolve(false);
    const salt = Buffer.from(saltB64, "base64");
    const expected = Buffer.from(keyB64, "base64");
    return new Promise((resolve) => {
      crypto.pbkdf2(password, salt, iter, expected.length, "sha256", (err, key) => {
        if (err) return resolve(false);
        resolve(key.length === expected.length && crypto.timingSafeEqual(key, expected));
      });
    });
  }

  const [algo, n, saltB64, keyB64] = stored.split("$");
  if (algo !== "scrypt" || !saltB64 || !keyB64) return Promise.resolve(false);
  const salt = Buffer.from(saltB64, "base64");
  const expected = Buffer.from(keyB64, "base64");
  return new Promise((resolve) => {
    crypto.scrypt(
      password,
      salt,
      expected.length,
      { N: Number(n) || N, r: R, p: P },
      (err, key) => {
        if (err) return resolve(false);
        resolve(key.length === expected.length && crypto.timingSafeEqual(key, expected));
      },
    );
  });
}

export const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function findUser(email: string): Promise<User | null> {
  return one<User>("select * from users where lower(email) = lower($1)", [email]);
}

export function newId(): string {
  return crypto.randomUUID();
}

export async function createUser(input: {
  email: string;
  name: string;
  passwordHash: string;
  verified?: boolean;
}): Promise<User> {
  const email = input.email.trim().toLowerCase();
  const role = ownerEmails().includes(email) ? "owner" : "user";
  const created = await one<User>(
    `insert into users (id, email, name, role, password_hash, verified, created_at)
     values ($1, $2, $3, $4, $5, $6, now())
     on conflict (email) do nothing
     returning *`,
    [newId(), email, input.name.trim().slice(0, 32) || email.split("@")[0], role, input.passwordHash, !!input.verified],
  );
  if (!created) throw new Error("email_taken");
  return created;
}

export async function touchLogin(email: string): Promise<void> {
  await rows("update users set last_login_at = now() where lower(email) = lower($1)", [email]);
}

export function publicUser(u: User) {
  return {
    email: u.email,
    name: u.name,
    role: u.role,
    verified: u.verified,
    totp_enabled: u.totp_enabled,
    created_at: u.created_at,
  };
}
