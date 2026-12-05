import { Pool } from "pg";

/**
 * Works with any Postgres that speaks TCP with TLS:
 * Prisma Postgres (db.prisma.io), Neon, Supabase pooler, Railway, self-hosted.
 * `DATABASE_URL` should be the *pooled* connection string in serverless.
 */
type Global = typeof globalThis & { __pzPool?: Pool };

function pool(): Pool {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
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
      ssl: url.includes("sslmode=disable") ? undefined : { rejectUnauthorized: false },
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
