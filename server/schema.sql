create table if not exists public.lr_members (
  account_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  active boolean not null default true,
  display_name text check (display_name is null or char_length(display_name) between 1 and 40)
);

create table if not exists public.lr_sessions (
  token_hash text primary key,
  account_id uuid not null references public.lr_members(account_id) on delete cascade,
  expires_at bigint not null
);
create index if not exists lr_sessions_account_id ON public.lr_sessions(account_id);
create index if not exists lr_sessions_expires_at ON public.lr_sessions(expires_at);

create table if not exists public.lr_progress (
  account_id uuid primary key references public.lr_members(account_id) on delete cascade,
  revision integer not null check (revision > 0),
  snapshot jsonb not null,
  updated_at bigint not null
);

alter table public.lr_members enable row level security;
alter table public.lr_sessions enable row level security;
alter table public.lr_progress enable row level security;
-- Supabase-Standardrechte können weiter reichen als der Dienst benötigt.
-- Erst den effektiven Objektvertrag zurücksetzen, dann nur das Nötige gewähren.
revoke all on public.lr_members, public.lr_sessions, public.lr_progress from public, anon, authenticated, service_role;
grant select, insert, update on public.lr_members, public.lr_progress to service_role;
grant select, insert, delete on public.lr_sessions to service_role;

-- Für bestehende Datenbanken
alter table public.lr_members add column if not exists display_name text check (display_name is null or char_length(display_name) between 1 and 40);
