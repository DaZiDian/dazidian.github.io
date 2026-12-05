-- DaZiDian Blog v2 — Postgres schema (Vercel / Neon)
-- psql "$DATABASE_URL" -f db/schema.sql

create table if not exists users (
  id            text primary key,
  email         text unique not null,
  name          text not null default '',
  role          text not null default 'user',
  password_hash text not null default '',
  verified      boolean not null default false,
  totp_secret   text not null default '',
  totp_enabled  boolean not null default false,
  recovery_hashes jsonb not null default '[]'::jsonb,
  verify_token  text,
  verify_expiry timestamptz,
  created_at    timestamptz not null default now(),
  last_login_at timestamptz
);

create table if not exists oauth_accounts (
  provider   text not null,
  subject    text not null,
  user_email text not null references users(email) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (provider, subject)
);
create index if not exists oauth_accounts_email_idx on oauth_accounts(user_email);

create table if not exists messages (
  id         text primary key,
  nickname   text not null,
  content    text not null,
  date       text not null,
  status     text not null default 'pending',
  ua         text default '',
  ip         text default '',
  location   text default '',
  email      text default '',
  reply      text default '',
  created_at timestamptz not null default now()
);
create index if not exists messages_status_idx on messages(status);

create table if not exists friends (
  id          text primary key,
  name        text not null,
  url         text not null unique,
  description text default '',
  logo        text default '',
  since       text default '',
  owner_email text,
  claim_token text,
  claim_exp   timestamptz,
  created_at  timestamptz not null default now()
);

create table if not exists friend_apps (
  id         text primary key,
  name       text not null,
  url        text not null,
  description text default '',
  logo       text default '',
  email      text not null,
  message    text default '',
  date       text default '',
  status     text not null default 'pending',
  ua         text default '',
  ip         text default '',
  created_at timestamptz not null default now()
);
create index if not exists friend_apps_status_idx on friend_apps(status);

create table if not exists likes (
  email      text not null,
  kind       text not null,
  target     text not null,
  created_at timestamptz not null default now(),
  primary key (email, kind, target)
);
create index if not exists likes_target_idx on likes(kind, target);

create table if not exists playlists (
  id         text primary key,
  email      text not null,
  name       text not null,
  created_at timestamptz not null default now()
);
create index if not exists playlists_email_idx on playlists(email);

create table if not exists playlist_songs (
  playlist_id text not null references playlists(id) on delete cascade,
  song_id     text not null,
  position    int not null default 0,
  primary key (playlist_id, song_id)
);

create table if not exists songs (
  id         text primary key,
  title      text not null,
  artist     text default '',
  album      text default '',
  src        text not null,
  cover      text default '',
  lyrics     text default '',
  duration   int default 0,
  position   int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists collection_categories (
  id       text primary key,
  name     text not null,
  en       text default '',
  position int not null default 0
);

create table if not exists collection_photos (
  id          text primary key,
  category_id text not null references collection_categories(id) on delete cascade,
  src         text not null,
  pattern     text default '',
  label       text default '',
  title       text default '',
  date        text default '',
  note        text default '',
  meta        jsonb not null default '{}'::jsonb,
  position    int not null default 0
);
create index if not exists collection_photos_cat_idx on collection_photos(category_id);

create table if not exists settings (
  id          int primary key default 1 check (id = 1),
  title       text not null default '',
  description text not null default '',
  icp         text not null default '',
  footer      text not null default '',
  updated_at  timestamptz not null default now()
);

create table if not exists email_changes (
  token      text primary key,
  email      text not null,
  new_email  text not null,
  expires_at timestamptz not null
);

create table if not exists pow_used (
  challenge text primary key,
  used_at   timestamptz not null default now()
);

create table if not exists friend_health (
  url        text primary key,
  status     int not null default 0,
  latency_ms int not null default 0,
  ok         boolean not null default false,
  error      text default '',
  checked_at timestamptz not null default now()
);

create table if not exists friend_alerts (
  url      text primary key,
  last_at  timestamptz not null,
  last_ok  boolean not null default false
);
