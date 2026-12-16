-- Report H1: on the web the PIN now locks the saved data itself, not just the screen.
--
-- "Forgot your PIN?" on a device with an account means: sign in again as the same account,
-- then choose a new PIN. For that, each web device keeps its vault key sealed with a random
-- secret that only the server holds, and the server gives that secret only to the same
-- account, signed in afresh, for a device that has not been removed. The server alone cannot
-- open anything: the sealed key never leaves the device.

create table public.device_unlock (
  device_id uuid primary key references public.devices (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  secret text not null check (length(secret) between 40 and 100),
  updated_at timestamptz not null default now()
);

alter table public.device_unlock enable row level security;
revoke all on public.device_unlock from anon, authenticated;

create function public.set_device_unlock(p_device_id uuid, p_secret text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_user();
begin
  if not exists (select 1 from public.devices d where d.id = p_device_id and d.user_id = v_me and d.revoked_at is null) then
    raise exception 'This device is not signed in to your account' using errcode = '42501';
  end if;
  insert into public.device_unlock (device_id, user_id, secret) values (p_device_id, v_me, p_secret)
    on conflict (device_id) do update set user_id = v_me, secret = excluded.secret, updated_at = now();
end;
$$;

create function public.get_device_unlock(p_device_id uuid)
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
  return v_secret;
end;
$$;

revoke all on function public.set_device_unlock(uuid, text) from public, anon, authenticated;
revoke all on function public.get_device_unlock(uuid) from public, anon, authenticated;
grant execute on function public.set_device_unlock(uuid, text) to authenticated;
grant execute on function public.get_device_unlock(uuid) to authenticated;

-- A removed device can no longer be opened by signing in: its secret goes with it.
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
  delete from public.device_unlock where device_id = p_device_id;
end;
$$;

-- However a device is removed (by its owner, by a family approval that signs out the person's
-- other devices, or by starting fresh), it stops getting reminders and can no longer be opened
-- by signing in.
create function public.forget_removed_device()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.push_devices where device_id = new.id;
  delete from public.device_unlock where device_id = new.id;
  return new;
end;
$$;
revoke all on function public.forget_removed_device() from public, anon, authenticated;

create trigger devices_forget_removed
  after update of revoked_at on public.devices
  for each row when (old.revoked_at is null and new.revoked_at is not null)
  execute function public.forget_removed_device();
