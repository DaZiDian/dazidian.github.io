-- v2 content schema. Apply with: psql "$DATABASE_URL" -f schema.sql
-- The JSON snapshot in data/content.json is the seed source.

create extension if not exists pgcrypto;

create table if not exists posts (
  id           bigint primary key,
  slug         text not null unique,
  title        text not null,
  content      text not null default '',
  excerpt      text not null default '',
  tags         text[] not null default '{}',
  status       text not null default 'draft' check (status in ('draft', 'published')),
  published_on date not null default current_date,
  read_minutes integer not null default 1,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists posts_published_date_idx on posts (published_on desc, id desc) where status = 'published';

create table if not exists messages (
  id           bigserial primary key,
  nickname     text not null,
  content      text not null check (length(content) <= 2000),
  published_on date not null default current_date,
  status       text not null default 'approved' check (status in ('pending', 'approved', 'hidden')),
  created_at   timestamptz not null default now()
);

create index if not exists messages_approved_date_idx on messages (published_on desc, id desc) where status = 'approved';

create table if not exists friends (
  id           bigserial primary key,
  name         text not null,
  url          text not null unique,
  description  text not null default '',
  logo_url     text not null default '',
  status       text not null default 'approved' check (status in ('pending', 'approved', 'rejected')),
  created_at   timestamptz not null default now()
);

create table if not exists users (
  id            uuid primary key default gen_random_uuid(),
  email         text not null unique,
  display_name  text not null default '',
  role          text not null default 'user' check (role in ('user', 'owner')),
  created_at    timestamptz not null default now(),
  last_login_at timestamptz
);

-- Public feeds never expose email/birthday/contact_email/admin_note.
create or replace view public_messages as
  select id, nickname, content, published_on, created_at
  from messages
  where status = 'approved';
