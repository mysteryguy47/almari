-- A device that can no longer sign in still hears that it was removed, or that its account was
-- deleted (22 Dec 2026).
--
-- "A removed device is wiped the next time it connects" held only while its sign-in lasted. Changing
-- the password ends the sign-in on every other device, and the app itself tells someone whose phone is
-- lost to do both: that phone could then never ask, and kept its papers. The other devices of a deleted
-- account were in the same place. They may now ask that one thing without a sign-in.

-- What is left of a deleted account's devices: their random numbers, for a year, and nothing that says
-- whose they were. A device clears itself only on finding itself here, never because the server does
-- not know it: after a restored backup the only copy of someone's papers may be on that device.
create table public.gone_devices (
  id uuid primary key,
  -- Its owner had removed it before the account went: then everything on it goes.
  removed boolean not null,
  at timestamptz not null default now()
);
alter table public.gone_devices enable row level security;
revoke all on public.gone_devices from anon, authenticated;

create function public.remember_gone_device()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.gone_devices (id, removed) values (old.id, old.revoked_at is not null)
    on conflict (id) do update set removed = excluded.removed, at = now();
  return null;
end;
$$;
revoke all on function public.remember_gone_device() from public, anon, authenticated;

-- Devices are deleted only with their account, however that is done (delete_my_account, or by us on request).
create trigger remember_gone_device after delete on public.devices
  for each row execute function public.remember_gone_device();

-- 'removed', 'deleted' (its account was), or null: carry on. The number is random and known only to the
-- device and its owner's family, and the answer says nothing else.
create function public.device_gone(p_device_id uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_removed boolean;
begin
  -- In use now, perhaps by another account since.
  select d.revoked_at is not null into v_removed from public.devices d where d.id = p_device_id;
  if found then
    return case when v_removed then 'removed' end;
  end if;
  select g.removed into v_removed from public.gone_devices g where g.id = p_device_id;
  if found then
    return case when v_removed then 'removed' else 'deleted' end;
  end if;
  return null;
end;
$$;
revoke all on function public.device_gone(uuid) from public, anon, authenticated;
grant execute on function public.device_gone(uuid) to anon, authenticated;

select cron.schedule('almari-gone-devices', '53 3 * * *', $job$delete from public.gone_devices where at < now() - interval '1 year'$job$);
