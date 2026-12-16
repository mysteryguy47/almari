-- Report L14: the family key was never changed after someone was removed.
--
-- A removed member keeps the family key they had. The server already stops them
-- reading anything (row-level security), but a copy of the data that leaked later
-- would open with that key. So when someone leaves or is removed, the family's key
-- is changed: the next remaining member's device makes a new key, seals it to every
-- remaining member's account key, and re-seals the family's records with it.
--
-- The server cannot make keys (it never sees them). It marks the family as due a new
-- key, checks the new key reaches everyone who had the old one, and moves the
-- family's key version on.

alter table public.families add column key_rotation_due boolean not null default false;

-- Whoever goes (removed, left, or deleted their account), the family is due a new key.
create or replace function public.drop_membership(p_family_id uuid, p_user_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.family_members where family_id = p_family_id and user_id = p_user_id;
  delete from public.family_keys where family_id = p_family_id and user_id = p_user_id;
  delete from public.removal_requests where family_id = p_family_id and (user_id = p_user_id or requested_by = p_user_id);
  delete from public.records where family_id = p_family_id and visible_to = p_user_id;
  if not exists (select 1 from public.family_members where family_id = p_family_id) then
    delete from public.families where id = p_family_id;
    return true;
  end if;
  update public.families set key_rotation_due = true where id = p_family_id;
  return false;
end;
$$;

-- Every account key that can open the family's current key: the new key must be sealed to each.
create function public.rotation_targets(p_family_id uuid)
returns table (user_id uuid, user_key_version int, public_key text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.require_member(p_family_id);
  return query
    select k.user_id, k.user_key_version, u.public_key
    from public.family_keys k
    join public.families f on f.id = k.family_id and f.key_version = k.key_version
    join public.family_members m on m.family_id = k.family_id and m.user_id = k.user_id
    join public.user_keys u on u.user_id = k.user_id and u.version = k.user_key_version
    where k.family_id = p_family_id;
end;
$$;

-- p_boxes: [{ "user_id": uuid, "user_key_version": int, "box": text }], the new key sealed to each target.
-- Returns the new key version. Refused if another device changed the key first.
create function public.rotate_family_key(p_family_id uuid, p_from_version int, p_boxes jsonb)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_member(p_family_id);
  v_family public.families%rowtype;
  v_next int;
  v_missing int;
  v_box jsonb;
begin
  select * into v_family from public.families where id = p_family_id for update;
  if not v_family.key_rotation_due then
    raise exception 'This family''s key does not need changing' using errcode = '22023';
  end if;
  if v_family.key_version <> p_from_version then
    raise exception 'The family''s key was already changed' using errcode = '40001';
  end if;
  if jsonb_typeof(p_boxes) <> 'array' or jsonb_array_length(p_boxes) = 0 or jsonb_array_length(p_boxes) > 200 then
    raise exception 'Send the new key for everyone in the family' using errcode = '22023';
  end if;
  -- Only for people in the family, each box small.
  for v_box in select value from jsonb_array_elements(p_boxes) loop
    if not exists (select 1 from public.family_members m where m.family_id = p_family_id and m.user_id = (v_box ->> 'user_id')::uuid)
       or length(coalesce(v_box ->> 'box', '')) not between 1 and 1000 then
      raise exception 'A new key is for someone not in the family' using errcode = '42501';
    end if;
  end loop;
  -- Nobody who could open the old key is left out.
  select count(*) into v_missing from public.rotation_targets(p_family_id) t
    where not exists (
      select 1 from jsonb_array_elements(p_boxes) b
      where (b.value ->> 'user_id')::uuid = t.user_id and (b.value ->> 'user_key_version')::int = t.user_key_version
    );
  if v_missing > 0 then
    raise exception 'The new key must reach everyone in the family' using errcode = '22023';
  end if;
  v_next := v_family.key_version + 1;
  insert into public.family_keys (family_id, key_version, user_id, user_key_version, box, sealed_by)
    select p_family_id, v_next, (b.value ->> 'user_id')::uuid, (b.value ->> 'user_key_version')::int, b.value ->> 'box', v_me
    from jsonb_array_elements(p_boxes) b
    on conflict (family_id, key_version, user_id, user_key_version) do update set box = excluded.box, sealed_by = excluded.sealed_by;
  update public.families set key_version = v_next, key_rotation_due = false where id = p_family_id;
  -- Open invites carry the old key, and their links sit on member cards the removed person could read:
  -- they are cancelled, and the device that changed the key makes new ones.
  update public.invites set revoked_at = now()
    where family_id = p_family_id and accepted_at is null and revoked_at is null;
  return v_next;
end;
$$;

-- A family key sealed for a new device must be the family's current one: one sealed just
-- before the key changed would leave that device unable to open anything new.
create or replace function public.approve_device_request_family(p_request_id uuid, p_boxes jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_user();
  v_request public.device_requests%rowtype;
  v_box jsonb;
  v_family uuid;
  v_count int := 0;
begin
  select * into v_request from public.device_requests where id = p_request_id for update;
  if not found or v_request.status <> 'pending' or v_request.expires_at < now() then
    raise exception 'This request has expired or was already answered' using errcode = '22023';
  end if;
  if v_request.user_id = v_me then
    raise exception 'Approve from your own other device, or ask someone in the family' using errcode = '42501';
  end if;
  for v_box in select value from jsonb_array_elements(p_boxes) loop
    v_family := (v_box ->> 'family_id')::uuid;
    if exists (select 1 from public.family_members m where m.family_id = v_family and m.user_id = v_me)
       and exists (select 1 from public.family_members m where m.family_id = v_family and m.user_id = v_request.user_id) then
      if (v_box ->> 'key_version')::int is distinct from (select f.key_version from public.families f where f.id = v_family) then
        raise exception 'The family''s key just changed. Try again in a moment.' using errcode = '40001';
      end if;
      insert into public.family_keys (family_id, key_version, user_id, user_key_version, box, sealed_by)
        values (v_family, (v_box ->> 'key_version')::int, v_request.user_id, v_request.next_version, v_box ->> 'box', v_me)
        on conflict (family_id, key_version, user_id, user_key_version) do update set box = excluded.box, sealed_by = excluded.sealed_by;
      v_count := v_count + 1;
    end if;
  end loop;
  if v_count = 0 then
    raise exception 'You do not share a family with this person' using errcode = '42501';
  end if;
  update public.device_requests set status = 'approved', mode = 'family', approved_by = v_me where id = p_request_id;
end;
$$;

-- The same for letting someone in who asked to join: the key sealed to them must be the current one.
-- (The two-argument version stays for older app versions.)
create function public.complete_join(p_invite_id uuid, p_key_box text, p_key_version int)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_family uuid;
begin
  select family_id into v_family from public.invites where id = p_invite_id;
  if p_key_version is distinct from (select f.key_version from public.families f where f.id = v_family) then
    raise exception 'The family''s key just changed. Try again in a moment.' using errcode = '40001';
  end if;
  perform public.complete_join(p_invite_id, p_key_box);
end;
$$;

revoke all on function public.rotation_targets(uuid) from public, anon, authenticated;
revoke all on function public.rotate_family_key(uuid, int, jsonb) from public, anon, authenticated;
revoke all on function public.complete_join(uuid, text, int) from public, anon, authenticated;
grant execute on function public.rotation_targets(uuid) to authenticated;
grant execute on function public.rotate_family_key(uuid, int, jsonb) to authenticated;
grant execute on function public.complete_join(uuid, text, int) to authenticated;
