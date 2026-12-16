-- Report M9: anyone in the family could remove anyone's device, which wipes it.
-- Now only the account that uses a device can remove it. Someone who lost a phone
-- signs in on another device (or asks a family member to lend one) and removes it there.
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
end;
$$;
