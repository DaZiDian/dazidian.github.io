import { readFileSync, existsSync } from "node:fs";
import { Client } from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const root = new URL("../", import.meta.url);
const read = (name) => {
  const p = new URL(`data/${name}.json`, root);
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, "utf8"));
};
const ts = (v) => (v ? new Date(v) : null);

const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();
await client.query("set search_path to app, public");

const counts = {};

// users + oauth bindings
const users = read("users") || [];
for (const u of users) {
  await client.query(
    `insert into users
       (id, email, name, role, password_hash, verified, totp_secret, totp_enabled,
        recovery_hashes, verify_token, verify_expiry, created_at, last_login_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13)
     on conflict (email) do nothing`,
    [
      u.id || u.email,
      u.email,
      u.name || "",
      u.role || "user",
      u.password_hash || "",
      !!u.verified,
      u.totp_secret || "",
      !!u.totp_enabled,
      JSON.stringify(u.recovery || []),
      u.verify_token || null,
      ts(u.verify_expiry),
      ts(u.created_at) || new Date(),
      ts(u.last_login_at),
    ],
  );
  for (const [provider, subject] of Object.entries(u.oauth || {})) {
    if (!subject) continue;
    await client.query(
      `insert into oauth_accounts (provider, subject, user_email) values ($1,$2,$3)
       on conflict do nothing`,
      [provider, subject, u.email],
    );
  }
}
counts.users = users.length;

// friends
const friends = read("friends") || [];
for (const f of friends) {
  await client.query(
    `insert into friends (id, name, url, description, logo, since, owner_email)
     values ($1,$2,$3,$4,$5,$6,$7)
     on conflict (url) do nothing`,
    [f.id || f.url, f.name || "", f.url, f.desc || f.description || "", f.logo || "", f.since || "", f.owner_email || null],
  );
}
counts.friends = friends.length;

// messages
const messages = read("messages") || [];
for (const m of messages) {
  await client.query(
    `insert into messages (id, nickname, content, date, status, ua, ip, location, email, reply)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     on conflict (id) do nothing`,
    [
      m.id || `m_${Math.random().toString(16).slice(2)}`,
      m.nickname || "访客",
      m.content || "",
      m.date || "",
      m.status || "approved",
      m.ua || "",
      m.ip || "",
      m.location || "",
      m.email || "",
      m.reply || "",
    ],
  );
}
counts.messages = messages.length;

// songs
const music = read("music") || { songs: [] };
let songPos = 0;
for (const s of music.songs || []) {
  await client.query(
    `insert into songs (id, title, artist, album, src, cover, lyrics, duration, position)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     on conflict (id) do nothing`,
    [s.id, s.title || "", s.artist || "", s.album || "", s.src, s.cover || "", s.lyrics || "", Math.round(s.duration || 0), s.order ?? ++songPos],
  );
  songPos += 1;
}
counts.songs = (music.songs || []).length;

// collections
const collections = read("collections") || { categories: [] };
let catPos = 0;
for (const c of collections.categories || []) {
  await client.query(
    `insert into collection_categories (id, name, en, position) values ($1,$2,$3,$4)
     on conflict (id) do nothing`,
    [c.id, c.name || "", c.en || "", catPos++],
  );
  let photoPos = 0;
  for (const p of c.photos || []) {
    await client.query(
      `insert into collection_photos
         (id, category_id, src, pattern, label, title, date, note, meta, position)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)
       on conflict (id) do nothing`,
      [p.id, c.id, p.src || "", p.pattern || "", p.label || "", p.title || "", p.date || "", p.note || "", JSON.stringify(p.meta || {}), photoPos++],
    );
  }
}
counts.categories = (collections.categories || []).length;

console.log("migrated", counts);

const tables = ["users", "oauth_accounts", "friends", "messages", "songs", "collection_categories", "collection_photos"];
for (const t of tables) {
  const r = await client.query(`select count(*)::int as n from ${t}`);
  console.log(`  ${t}: ${r.rows[0].n}`);
}
await client.end();
