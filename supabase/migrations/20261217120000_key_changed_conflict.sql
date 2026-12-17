-- "The family's key just changed" answered as 409 Conflict (PT409), not as a serialization
-- failure (40001). PostgREST 14, here and on the hosted project, retries any call that fails with
-- 40001, and these functions fail the same way every time, so one such call ran again and again
-- without end, holding a database connection, long after the app had given up (found while
-- checking the re-test fixes on 17 December). The function bodies are unchanged otherwise.

create or replace function public.rotate_family_key(p_family_id uuid, p_from_version int, p_boxes jsonb)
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
    raise exception 'The family''s key was already changed' using errcode = 'PT409';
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
        raise exception 'The family''s key just changed. Try again in a moment.' using errcode = 'PT409';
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

create or replace function public.complete_join(p_invite_id uuid, p_key_box text, p_key_version int)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_family uuid;
begin
  select family_id into v_family from public.invites where id = p_invite_id;
  if p_key_version is distinct from (select f.key_version from public.families f where f.id = v_family) then
    raise exception 'The family''s key just changed. Try again in a moment.' using errcode = 'PT409';
  end if;
  perform public.complete_join(p_invite_id, p_key_box);
end;
$$;
