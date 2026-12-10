import { query, rows, one } from "./db.js";

/**
 * 文章存在 app.posts 里：站点启动时用 /api/go/posts 拉到索引，详情页再用
 * /api/go/posts/<slug> 取正文。构建期生成的静态页仍然从 data/posts.json 走，
 * 所以「在线发布」和「静态收录」是两条互不影响的路径。
 */
export type PostRecord = {
  slug: string;
  title: string;
  date: string;
  updated: string;
  tags: string[];
  status: string;
  kind: string;
  excerpt: string;
  content: string;
  read: number;
  position: number;
};

let ready: Promise<void> | null = null;

export function ensurePosts(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await query(`
        create table if not exists posts (
          slug text primary key,
          title text not null,
          date text not null default '',
          updated text not null default '',
          tags jsonb not null default '[]'::jsonb,
          status text not null default 'published',
          kind text not null default 'blog',
          excerpt text not null default '',
          content text not null default '',
          read int not null default 1,
          position int not null default 0,
          created_at timestamptz not null default now()
        )`);
      await query("create index if not exists posts_status_idx on posts (status, date desc)");
    })().catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

const toTags = (raw: unknown): string[] => {
  if (Array.isArray(raw)) return raw.map((x) => String(x)).filter(Boolean).slice(0, 8);
  if (typeof raw === "string") return raw.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 8);
  return [];
};

export function slugify(input: string): string {
  const base = String(input || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return base || `post-${Date.now().toString(36)}`;
}

const shape = (row: Record<string, unknown>): PostRecord => ({
  slug: String(row.slug),
  title: String(row.title),
  date: String(row.date || ""),
  updated: String(row.updated || row.date || ""),
  tags: Array.isArray(row.tags) ? (row.tags as string[]) : toTags(row.tags),
  status: String(row.status || "published"),
  kind: String(row.kind || "blog"),
  excerpt: String(row.excerpt || ""),
  content: String(row.content || ""),
  read: Number(row.read || 1),
  position: Number(row.position || 0),
});

export async function listPosts(): Promise<PostRecord[]> {
  await ensurePosts();
  const list = await rows<Record<string, unknown>>(
    "select slug,title,date,updated,tags,status,kind,excerpt,read,position,content from posts order by date desc nulls last, slug asc",
  );
  return list.map(shape);
}

export async function getPost(slug: string): Promise<PostRecord | null> {
  await ensurePosts();
  const row = await one<Record<string, unknown>>("select * from posts where slug = $1", [slug]);
  return row ? shape(row) : null;
}

export function countWords(content: string): number {
  const chars = String(content || "").replace(/\s+/g, "").length;
  return Math.max(1, Math.round(chars / 500));
}

export async function savePost(input: Partial<PostRecord> & { slug?: string; title: string }): Promise<PostRecord> {
  await ensurePosts();
  const slug = input.slug ? slugify(input.slug) : slugify(input.title);
  const today = new Date().toISOString().slice(0, 10);
  const content = String(input.content || "");
  const row = await one<Record<string, unknown>>(
    `insert into posts (slug,title,date,updated,tags,status,kind,excerpt,content,read,position)
     values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,
             (select coalesce(max(position),0)+1 from posts))
     on conflict (slug) do update set
       title = excluded.title,
       date = coalesce(nullif(excluded.date,''), posts.date),
       updated = $4,
       tags = excluded.tags,
       status = excluded.status,
       kind = excluded.kind,
       excerpt = excluded.excerpt,
       content = excluded.content,
       read = excluded.read
     returning *`,
    [
      slug,
      String(input.title).slice(0, 160),
      String(input.date || today),
      today,
      JSON.stringify(toTags(input.tags)),
      String(input.status || "published"),
      String(input.kind || "blog"),
      String(input.excerpt || "").slice(0, 400),
      content,
      input.read || countWords(content),
    ],
  );
  return shape(row as Record<string, unknown>);
}

export async function updatePost(slug: string, patch: Partial<PostRecord>): Promise<PostRecord | null> {
  await ensurePosts();
  const current = await getPost(slug);
  if (!current) return null;
  /* 只覆盖「明确传了值」的字段：patch 里缺省/undefined 的键（例如后台编辑
     时没有传 kind）必须保留旧值，否则会写成 null 触发 not-null 约束。 */
  const pick = <K extends keyof PostRecord>(key: K): PostRecord[K] =>
    patch[key] === undefined || patch[key] === null ? current[key] : (patch[key] as PostRecord[K]);
  const merged = {
    ...current,
    title: String(pick("title") || current.title),
    date: String(pick("date") || current.date),
    updated: new Date().toISOString().slice(0, 10),
    tags: patch.tags !== undefined ? toTags(patch.tags) : current.tags,
    status: String(pick("status") || "published"),
    kind: String(pick("kind") || "blog"),
    excerpt: String(pick("excerpt") ?? ""),
    content: String(pick("content") ?? current.content),
    read: Number(pick("read") || 0) || countWords(String(pick("content") ?? current.content)),
  };
  const row = await one<Record<string, unknown>>(
    `update posts set title=$2, date=$3, updated=$4, tags=$5::jsonb, status=$6, kind=$7,
       excerpt=$8, content=$9, read=$10 where slug=$1 returning *`,
    [
      slug,
      merged.title.slice(0, 160),
      merged.date || new Date().toISOString().slice(0, 10),
      merged.updated,
      JSON.stringify(merged.tags),
      merged.status,
      merged.kind,
      String(merged.excerpt || "").slice(0, 400),
      merged.content,
      merged.read,
    ],
  );
  return row ? shape(row as Record<string, unknown>) : null;
}

export async function deletePost(slug: string): Promise<string | null> {
  await ensurePosts();
  const removed = await rows<{ slug: string }>("delete from posts where slug = $1 returning slug", [slug]);
  return removed.length ? removed[0].slug : null;
}
