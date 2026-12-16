-- Report H5: the web app had no reminders.
--
-- Web push with no content. Each browser that turns reminders on gives its push address
-- (from the browser's push service), and the times of its next reminders, worked out on
-- the device from the family's papers and tasks. The server stores only those times: never
-- what a reminder is about. At each time a scheduled job sends that browser an empty push;
-- the browser shows "Something in Almari needs you", and the app, once unlocked, shows what.
--
-- The sending is done by the send-reminders edge function (it signs with the VAPID key,
-- which only Supabase holds). pg_cron calls it every five minutes through pg_net; its
-- address and shared secret are read from Supabase Vault, set when deploying:
--   select vault.create_secret('<functions url>/send-reminders', 'almari_reminders_url');
--   select vault.create_secret('<REMINDERS_SECRET>', 'almari_reminders_secret');
-- Until both are set, the job does nothing.

create table public.push_devices (
  device_id uuid primary key references public.devices (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null check (endpoint like 'https://%' and length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) between 1 and 200),
  auth text not null check (length(auth) between 1 and 100),
  updated_at timestamptz not null default now()
);
create index push_devices_user on public.push_devices (user_id);

create table public.push_times (
  device_id uuid not null references public.push_devices (device_id) on delete cascade,
  at timestamptz not null,
  primary key (device_id, at)
);
create index push_times_at on public.push_times (at);

-- Only the functions below touch these tables.
alter table public.push_devices enable row level security;
alter table public.push_times enable row level security;
revoke all on public.push_devices, public.push_times from anon, authenticated;

-- This browser's push address. The device must be this account's, and not removed.
create function public.save_push_device(p_device_id uuid, p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_user();
begin
  if not exists (select 1 from public.devices d where d.id = p_device_id and d.user_id = v_me and d.revoked_at is null) then
    raise exception 'This device is not signed in to your account' using errcode = '42501';
  end if;
  insert into public.push_devices (device_id, user_id, endpoint, p256dh, auth)
    values (p_device_id, v_me, p_endpoint, p_p256dh, p_auth)
    on conflict (device_id) do update
      set user_id = v_me, endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
end;
$$;

-- Replaces this browser's coming reminder times: only times, at most 60, in the next 60 days.
create function public.set_push_times(p_device_id uuid, p_times timestamptz[])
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
  delete from public.push_times where device_id = p_device_id;
  insert into public.push_times (device_id, at)
    select distinct p_device_id, t from unnest(coalesce(p_times, '{}')) t
    where t > now() and t < now() + interval '60 days';
end;
$$;

create function public.forget_push_device(p_device_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.push_devices where device_id = p_device_id and user_id = public.require_user();
end;
$$;

-- For the send-reminders function (service role): takes the reminders now due, one push per
-- browser however many fall due together. Ones more than six hours late are dropped unsent.
create function public.take_due_pushes()
returns table (device_id uuid, endpoint text)
language plpgsql security definer set search_path = ''
as $$
begin
  return query
    with due as (
      delete from public.push_times t where t.at <= now() returning t.device_id, t.at
    )
    select p.device_id, p.endpoint
    from public.push_devices p
    where p.device_id in (select due.device_id from due where due.at > now() - interval '6 hours');
end;
$$;

-- The push service says this address is gone (the person turned notifications off, or cleared the site).
create function public.drop_push_device(p_device_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  delete from public.push_devices where device_id = p_device_id;
$$;

-- The push service failed (not "gone"): that browser is tried again in ten minutes.
create function public.retry_push(p_device_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.push_times (device_id, at)
    select p_device_id, now() + interval '10 minutes'
    where exists (select 1 from public.push_devices where device_id = p_device_id)
  on conflict do nothing;
$$;

revoke all on function public.save_push_device(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.set_push_times(uuid, timestamptz[]) from public, anon, authenticated;
revoke all on function public.forget_push_device(uuid) from public, anon, authenticated;
revoke all on function public.take_due_pushes() from public, anon, authenticated;
revoke all on function public.drop_push_device(uuid) from public, anon, authenticated;
revoke all on function public.retry_push(uuid) from public, anon, authenticated;
grant execute on function public.save_push_device(uuid, text, text, text) to authenticated;
grant execute on function public.set_push_times(uuid, timestamptz[]) to authenticated;
grant execute on function public.forget_push_device(uuid) to authenticated;
grant execute on function public.take_due_pushes() to service_role;
grant execute on function public.drop_push_device(uuid) to service_role;
grant execute on function public.retry_push(uuid) to service_role;

-- A removed device stops getting reminders at once.
create or replace function public.revoke_device(p_device_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_user();
  v_owner uuid;
begin
  select user_id into v_owner from public.devices where id = p_device_id;
  if v_owner is null or v_owner <> v_me then
    raise exception 'You cannot remove this device: only the person who uses it can' using errcode = '42501';
  end if;
  update public.devices set revoked_at = now(), revoked_by = v_me where id = p_device_id and revoked_at is null;
  delete from public.push_devices where device_id = p_device_id;
end;
$$;

-- Every five minutes, when something is due and the function's address and secret are set.
create extension if not exists pg_net with schema extensions;
select cron.schedule('almari-send-reminders', '*/5 * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'almari_reminders_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'almari_reminders_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  )
  where exists (select 1 from public.push_times where at <= now())
    and exists (select 1 from vault.decrypted_secrets where name = 'almari_reminders_url')
    and exists (select 1 from vault.decrypted_secrets where name = 'almari_reminders_secret');
$job$);
