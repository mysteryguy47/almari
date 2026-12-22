-- What the app says it keeps about invites, made true (22 Dec 2026).

-- Deleting an account promises that the email address is deleted, but the invites that person had
-- accepted kept it. Those go with the account now. An invite nobody has accepted belongs to the
-- family that sent it, and stays: that is how someone without an account is asked in.
create or replace function public.delete_my_account()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_user();
  v_family uuid;
begin
  for v_family in select family_id from public.family_members where user_id = v_me loop
    perform public.drop_membership(v_family, v_me);
  end loop;
  delete from public.invites where accepted_by = v_me;
  delete from auth.users where id = v_me;
end;
$$;

-- Every invite holds the email address of the person asked in, and stayed on the server for good.
-- Used, cancelled or run out, it is kept 30 days more, so that its link can still say what happened,
-- and then removed every night (pg_cron, as for the expired records).
create or replace function public.purge_old_invites()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  -- least() passes over the dates that are not set.
  delete from public.invites where least(accepted_at, revoked_at, expires_at) < now() - interval '30 days';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.purge_old_invites() from public, anon, authenticated;
select cron.schedule('almari-old-invites', '41 3 * * *', 'select public.purge_old_invites()');

-- A fresh start nobody came back to finish holds a device's name. It counts for seven days after it
-- is ready (fresh_start_status), and the privacy policy says 30 days in all: it goes then too.
select cron.schedule('almari-old-fresh-starts', '47 3 * * *', $job$delete from public.fresh_starts where ready_at < now() - interval '7 days'$job$);
