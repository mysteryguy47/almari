-- Re-test of 16 December: the server side of findings N35, N39, N15 and N37.

-- ---------------------------------------------------------------- N35: a due reminder survives a re-send

-- The sender runs every five minutes and takes what is due. A browser sends its list of coming
-- times again whenever it opens or syncs, and that list used to replace everything: a re-send at
-- 15:29 dropped the 15:30 reminder before the sender's 15:30 run could take it. Now only times
-- more than two minutes ahead are replaced (two minutes covers a browser whose clock runs ahead
-- of the server's); anything nearer, or already due, stays for the sender.
create or replace function public.set_push_times(p_device_id uuid, p_times timestamptz[])
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_user();
begin
  if not exists (select 1 from public.push_devices p where p.device_id = p_device_id and p.user_id = v_me) then
    raise exception 'Turn on reminders on this device first' using errcode = '22023';
  end if;
  if coalesce(array_length(p_times, 1), 0) > 60 then
    raise exception 'At most 60 reminder times' using errcode = '22023';
  end if;
  delete from public.push_times where device_id = p_device_id and at > now() + interval '2 minutes';
  insert into public.push_times (device_id, at)
    select distinct p_device_id, t from unnest(coalesce(p_times, '{}')) t
    where t > now() and t < now() + interval '60 days'
  on conflict do nothing;
end;
$$;

-- ---------------------------------------------------------------- N39: someone else's device is refused plainly

-- It never touched another account's device (the delete was limited to the caller's own), but it
-- now says no, as the other device functions do.
create or replace function public.forget_push_device(p_device_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_user();
  v_owner uuid;
begin
  select d.user_id into v_owner from public.devices d where d.id = p_device_id;
  if v_owner is not null and v_owner <> v_me then
    raise exception 'Only the person who uses this device can turn its reminders off' using errcode = '42501';
  end if;
  delete from public.push_devices where device_id = p_device_id and user_id = v_me;
end;
$$;

-- ---------------------------------------------------------------- notices to the account's other devices

-- What an account's other devices are told about: a PIN reset by signing in again (N15), and a
-- fresh start asked for (N37). Only kinds, device names and times: nothing from the family.
create table public.account_notices (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('pin-reset', 'fresh-start')),
  device_id uuid,
  device_name text check (device_name is null or length(device_name) <= 80),
  at timestamptz not null default now()
);
create index account_notices_user on public.account_notices (user_id, at desc);
alter table public.account_notices enable row level security;
revoke all on public.account_notices from anon, authenticated;

-- ---------------------------------------------------------------- N15: a PIN reset by signing in again

-- At most five a day for an account, and every other device of the account is told. The web
-- device's unlock secret (below) counts as a reset; a phone asks for it before the new PIN.
create function public.note_pin_reset(p_device_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_user();
  v_name text;
begin
  select d.name into v_name from public.devices d where d.id = p_device_id and d.user_id = v_me and d.revoked_at is null;
  if v_name is null then
    raise exception 'This device was removed, or it never saved a way back in' using errcode = '42501';
  end if;
  if (select count(*) from public.account_notices n
      where n.user_id = v_me and n.kind = 'pin-reset' and n.at > now() - interval '1 day') >= 5 then
    raise exception 'Too many PIN resets today. Try again tomorrow.' using errcode = '54000';
  end if;
  insert into public.account_notices (user_id, kind, device_id, device_name) values (v_me, 'pin-reset', p_device_id, v_name);
end;
$$;

create or replace function public.get_device_unlock(p_device_id uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_user();
  v_secret text;
begin
  select u.secret into v_secret
  from public.device_unlock u
  join public.devices d on d.id = u.device_id
  where u.device_id = p_device_id and u.user_id = v_me and d.user_id = v_me and d.revoked_at is null;
  if v_secret is null then
    raise exception 'This device was removed, or it never saved a way back in' using errcode = '42501';
  end if;
  perform public.note_pin_reset(p_device_id);
  return v_secret;
end;
$$;

create function public.my_account_notices(p_since timestamptz)
returns table (id bigint, kind text, device_id uuid, device_name text, at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  return query
    select n.id, n.kind, n.device_id, n.device_name, n.at
    from public.account_notices n
    where n.user_id = public.require_user() and n.at > greatest(coalesce(p_since, '-infinity'), now() - interval '30 days')
    order by n.at desc
    limit 20;
end;
$$;

-- ---------------------------------------------------------------- N37: starting fresh waits while another device can stop it

-- Starting fresh signs out every other device of the account, and they wipe their copy. Someone
-- holding only the person's Google login could do it. So when another device of the account is
-- still signed in, a fresh start is asked for first and can go ahead seven days later; any
-- device of the account is told and can stop it. A ready fresh start must be used within the
-- following seven days, or it has to be asked for again.
create table public.fresh_starts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  device_id uuid not null,
  device_name text not null check (length(device_name) between 1 and 80),
  asked_at timestamptz not null default now(),
  ready_at timestamptz not null
);
alter table public.fresh_starts enable row level security;
revoke all on public.fresh_starts from anon, authenticated;

create function public.family_can_help(p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.family_members a
    join public.family_members b on a.family_id = b.family_id and b.user_id <> a.user_id
    where a.user_id = p_user
  );
$$;

create function public.ask_fresh_start(p_device_id uuid, p_device_name text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_user();
  v_row public.fresh_starts%rowtype;
  v_others int;
begin
  if public.family_can_help(v_me) then
    raise exception 'Someone in your family can let you back in. Ask them to approve this device.' using errcode = '42501';
  end if;
  delete from public.fresh_starts where user_id = v_me and ready_at < now() - interval '7 days';
  select * into v_row from public.fresh_starts where user_id = v_me;
  if not found then
    select count(*) into v_others from public.devices d
      where d.user_id = v_me and d.revoked_at is null and d.id <> p_device_id;
    insert into public.fresh_starts (user_id, device_id, device_name, ready_at)
      values (v_me, p_device_id, left(coalesce(nullif(trim(p_device_name), ''), 'A new device'), 80),
              case when v_others > 0 then now() + interval '7 days' else now() end)
      returning * into v_row;
    if v_others > 0 then
      insert into public.account_notices (user_id, kind, device_id, device_name)
        values (v_me, 'fresh-start', p_device_id, v_row.device_name);
    end if;
  end if;
  -- "ready" by the server's clock, never the device's: a phone set ahead must not think it may go on.
  return jsonb_build_object('device_id', v_row.device_id, 'device_name', v_row.device_name,
    'asked_at', v_row.asked_at, 'ready_at', v_row.ready_at, 'ready', v_row.ready_at <= now());
end;
$$;

create function public.fresh_start_status()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_row public.fresh_starts%rowtype;
begin
  select * into v_row from public.fresh_starts f
    where f.user_id = public.require_user() and f.ready_at >= now() - interval '7 days';
  if not found then
    return null;
  end if;
  return jsonb_build_object('device_id', v_row.device_id, 'device_name', v_row.device_name,
    'asked_at', v_row.asked_at, 'ready_at', v_row.ready_at, 'ready', v_row.ready_at <= now());
end;
$$;

create function public.stop_fresh_start()
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.fresh_starts where user_id = public.require_user();
  return found;
end;
$$;

create or replace function public.reset_vault(p_public_key text, p_keyring_box text)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_user();
  v_next int := coalesce(public.my_current_version(), 0) + 1;
  v_family uuid;
begin
  if public.family_can_help(v_me) then
    raise exception 'Someone in your family can let you back in. Ask them to approve this device.' using errcode = '42501';
  end if;
  -- Another device still signed in: only after the seven days of a fresh start it could have stopped.
  if exists (
       select 1 from public.devices d
       where d.user_id = v_me and d.revoked_at is null
         and not exists (select 1 from public.fresh_starts f where f.user_id = v_me and f.device_id = d.id)
     )
     and not exists (
       select 1 from public.fresh_starts f
       where f.user_id = v_me and f.ready_at <= now() and f.ready_at >= now() - interval '7 days'
     ) then
    raise exception 'Starting fresh waits seven days while your other devices can stop it' using errcode = '42501';
  end if;
  for v_family in select family_id from public.family_members where user_id = v_me loop
    perform public.drop_membership(v_family, v_me);
  end loop;
  insert into public.user_keys (user_id, version, public_key) values (v_me, v_next, p_public_key);
  insert into public.user_vaults (user_id, current_version, keyring_box) values (v_me, v_next, p_keyring_box)
    on conflict (user_id) do update set current_version = excluded.current_version, keyring_box = excluded.keyring_box,
      recovery_box = null, kit_created_at = null;
  update public.devices set revoked_at = now(), revoked_by = v_me where user_id = v_me and revoked_at is null;
  delete from public.fresh_starts where user_id = v_me;
  return v_next;
end;
$$;

revoke all on function public.note_pin_reset(uuid) from public, anon, authenticated;
revoke all on function public.my_account_notices(timestamptz) from public, anon, authenticated;
revoke all on function public.family_can_help(uuid) from public, anon, authenticated;
revoke all on function public.ask_fresh_start(uuid, text) from public, anon, authenticated;
revoke all on function public.fresh_start_status() from public, anon, authenticated;
revoke all on function public.stop_fresh_start() from public, anon, authenticated;
grant execute on function public.note_pin_reset(uuid) to authenticated;
grant execute on function public.my_account_notices(timestamptz) to authenticated;
grant execute on function public.ask_fresh_start(uuid, text) to authenticated;
grant execute on function public.fresh_start_status() to authenticated;
grant execute on function public.stop_fresh_start() to authenticated;

-- The app shows the last 30 days of notices, and the privacy policy says they are kept 30 days:
-- older ones are removed every night (pg_cron, as for the expired records).
select cron.schedule('almari-old-notices', '29 3 * * *', $job$delete from public.account_notices where at < now() - interval '30 days'$job$);
