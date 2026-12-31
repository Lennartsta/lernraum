-- LEG-06: apply (after together.sql) before enabling the matching app release.
-- This migration does not erase any rows or modify private learning progress.
begin;

alter table public.lr_together_social add column if not exists feed_epoch uuid;
alter table public.lr_together_feed add column if not exists feed_epoch uuid;
create index if not exists lr_together_feed_account_epoch_created on public.lr_together_feed (account_id, feed_epoch, created_at desc);

create or replace function public.lr_rotate_league_feed_epoch()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.feed_epoch := pg_catalog.gen_random_uuid();
  elsif new.opt_in is distinct from old.opt_in then
    new.feed_epoch := pg_catalog.gen_random_uuid();
  else
    new.feed_epoch := old.feed_epoch;
  end if;
  return new;
end;
$$;
revoke all on function public.lr_rotate_league_feed_epoch() from public, anon, authenticated, service_role;
drop trigger if exists lr_social_feed_epoch_on_membership on public.lr_together_social;
create trigger lr_social_feed_epoch_on_membership
  before insert or update on public.lr_together_social
  for each row execute function public.lr_rotate_league_feed_epoch();

-- Existing participants may still see their current (legacy NULL) session. After
-- opting out and returning, no row from that session meets the visibility join.
-- Filter BEFORE limiting the feed, so hidden history cannot crowd it out.
create or replace view public.lr_visible_together_feed
with (security_invoker = true)
as
select f.id, f.account_id, f.display_name, f.kind, f.course_id, f.text, f.cheers, f.created_at
from public.lr_together_feed f
join public.lr_together_social s on s.account_id = f.account_id
where s.opt_in and s.feed_epoch is not distinct from f.feed_epoch;

revoke all on public.lr_visible_together_feed from public, anon, authenticated, service_role;
grant select on public.lr_visible_together_feed to service_role;
commit;
