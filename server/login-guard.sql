-- Optional Wave 5 password-login guard; NOT enabled by installing this draft.
-- Before opting in: validate the proxy and verify the retention job in the runbook.
begin;

create schema if not exists lr_login_guard;
revoke all on schema lr_login_guard from public, anon, authenticated, service_role;
grant usage on schema lr_login_guard to service_role;

create table if not exists lr_login_guard.attempt_windows (
  pair_key text primary key check (pair_key ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  checks smallint not null check (checks between 1 and 12)
);
create index if not exists lr_login_attempt_expiry_idx on lr_login_guard.attempt_windows(expires_at);
alter table lr_login_guard.attempt_windows enable row level security;
revoke all on lr_login_guard.attempt_windows from public, anon, authenticated, service_role;
grant select, insert, update on lr_login_guard.attempt_windows to service_role;

-- A single write either consumes a check or loses to the same pair's full
-- window. Cannot be overbooked by two different function instances. No direct
-- guest access and no privilege escalation through the function.
create or replace function public.lr_reserve_login_check(p_pair_key text)
returns integer
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '400ms'
as $$
declare
  checked_at timestamptz := pg_catalog.clock_timestamp();
  hold_until timestamptz;
begin
  if p_pair_key is null or p_pair_key !~ '^[0-9a-f]{64}$' then
    raise exception using message = 'Invalid login guard identifier', errcode = '22023';
  end if;
  insert into lr_login_guard.attempt_windows as w (pair_key, expires_at, checks)
    values (p_pair_key, checked_at + interval '15 minutes', 1)
    on conflict (pair_key) do update
      set expires_at = case when w.expires_at <= checked_at then excluded.expires_at else w.expires_at end,
          checks = case when w.expires_at <= checked_at then 1 else w.checks + 1 end
      where w.expires_at <= checked_at or w.checks < 12;
  if found then return 0; end if;
  select expires_at into hold_until from lr_login_guard.attempt_windows where pair_key = p_pair_key;
  if hold_until is null then return 1; end if;
  return greatest(1, least(900, ceil(extract(epoch from (hold_until - checked_at)))::integer));
end;
$$;
revoke all on function public.lr_reserve_login_check(text) from public, anon, authenticated, service_role;
grant execute on function public.lr_reserve_login_check(text) to service_role;

commit;
