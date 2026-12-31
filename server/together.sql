-- Lernraum (Gemeinsam lernen) & freiwillige Lernliga / Lernumfeld
-- Im Supabase SQL Editor ausführen (nach schema.sql).

create table if not exists public.lr_together_rooms (
  code text primary key check (code ~ '^[A-Z2-9]{6}$'),
  host_id uuid not null references public.lr_members(account_id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  config jsonb not null default '{}'::jsonb,
  package jsonb not null default '[]'::jsonb,
  state jsonb not null default '{}'::jsonb,
  revision integer not null default 1 check (revision > 0),
  created_at bigint not null,
  updated_at bigint not null,
  expires_at bigint not null
);
create index if not exists lr_together_rooms_expires_at on public.lr_together_rooms (expires_at);
create index if not exists lr_together_rooms_host_expires on public.lr_together_rooms (host_id, expires_at);

create table if not exists public.lr_together_members (
  room_code text not null references public.lr_together_rooms(code) on delete cascade,
  account_id uuid not null references public.lr_members(account_id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  weak_skills jsonb not null default '[]'::jsonb,
  last_seen bigint not null,
  joined_at bigint not null,
  primary key (room_code, account_id)
);
create index if not exists lr_together_members_account on public.lr_together_members (account_id);

create table if not exists public.lr_together_social (
  account_id uuid primary key references public.lr_members(account_id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  opt_in boolean not null default false,
  helper_courses jsonb not null default '[]'::jsonb,
  daily_summary jsonb not null default '{}'::jsonb,
  mastered_skills integer not null default 0 check (mastered_skills >= 0),
  streak_days integer not null default 0 check (streak_days >= 0),
  updated_at bigint not null
);
create index if not exists lr_together_social_opt_in on public.lr_together_social (account_id) where opt_in = true;

create table if not exists public.lr_together_feed (
  id uuid primary key,
  account_id uuid not null references public.lr_members(account_id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  kind text not null check (kind in ('session', 'exam', 'streak', 'milestone')),
  course_id text check (course_id is null or char_length(course_id) <= 24),
  text text not null check (char_length(text) between 1 and 240),
  cheers jsonb not null default '[]'::jsonb,
  created_at bigint not null
);
create index if not exists lr_together_feed_created_at on public.lr_together_feed (created_at desc);
alter table public.lr_together_feed add column if not exists feed_epoch uuid;
create index if not exists lr_together_feed_account_epoch_created on public.lr_together_feed (account_id, feed_epoch, created_at desc);

alter table public.lr_together_rooms enable row level security;
alter table public.lr_together_members enable row level security;
alter table public.lr_together_social enable row level security;
alter table public.lr_together_feed enable row level security;

-- Supabase-Standardrechte können weiter reichen als der Dienst benötigt.
-- Erst den effektiven Objektvertrag zurücksetzen, dann nur das Nötige gewähren.
revoke all on public.lr_together_rooms, public.lr_together_members, public.lr_together_social, public.lr_together_feed from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.lr_together_rooms, public.lr_together_members to service_role;
grant select, insert, update on public.lr_together_social, public.lr_together_feed to service_role;
