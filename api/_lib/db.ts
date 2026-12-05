import { Pool } from "pg";

/**
 * Works with any Postgres that speaks TCP with TLS:
 * Prisma Postgres (db.prisma.io), Neon, Supabase pooler, Railway, self-hosted.
 * `DATABASE_URL` should be the *pooled* connection string in serverless.
 */
type Global = typeof globalThis & { __pzPool?: Pool };

function pool(): Pool {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error("DATABASE_URL is not set");
  /* pg still parses `sslmode` from the URL and logs a SECURITY WARNING for the
     legacy aliases (prefer/require/verify-ca). We drive TLS through the `ssl`
     option below, so drop the query flag to keep the logs clean. */
  const url = (() => {
    try {
      const u = new URL(raw);
      u.searchParams.delete("sslmode");
      u.searchParams.delete("uselibpqcompat");
      return u.toString();
    } catch {
      return raw;
    }
  })();
  const g = globalThis as Global;
  if (!g.__pzPool) {
    g.__pzPool = new Pool({
      connectionString: url,
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
      // All tables live in the dedicated `app` schema so they never collide with
      // whatever else exists in the database (e.g. Prisma's default `public`).
      options: "-c search_path=app,public",
      ssl: raw.includes("sslmode=disable") ? undefined : { rejectUnauthorized: false },
    });
  }
  return g.__pzPool;
}

export async function rows<T = Record<string, unknown>>(
  query: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await pool().query(query, params as never[]);
  return res.rows as T[];
}

export async function one<T = Record<string, unknown>>(
  query: string,
  params: unknown[] = [],
): Promise<T | null> {
  const list = await rows<T>(query, params);
  return list[0] ?? null;
}

export async function query(query: string, params: unknown[] = []): Promise<void> {
  await pool().query(query, params as never[]);
}
