-- Report M8: items in "Recently deleted" were never removed from the server.
--
-- The 30-day clean-up ran only on a device, while the app was loading and before the sync
-- was watching, so the server was never told: the encrypted record and its files stayed for
-- good. The app now sends that clean-up. And so a family that never opens the app again is
-- cleaned up too, the app tells the server when an item went into Recently deleted (and,
-- for a paper, its file ids): the server expires it 32 days later (30, and two to spare
-- for a device's clock). Everything else in a record stays sealed; the server learns only
-- that something was deleted, and when.

alter table public.records add column deleted_at timestamptz;
alter table public.records add column deleted_files jsonb
  check (deleted_files is null or (jsonb_typeof(deleted_files) = 'array' and jsonb_array_length(deleted_files) <= 100));
create index records_deleted_at on public.records (deleted_at) where deleted_at is not null and not purged;

-- Files of expired papers, until a device of the family removes them from storage
-- (the database cannot remove a stored file itself).
create table public.expired_files (
  family_id uuid not null references public.families (id) on delete cascade,
  file_id text not null check (length(file_id) between 1 and 100),
  created_at timestamptz not null default now(),
  primary key (family_id, file_id)
);
alter table public.expired_files enable row level security;
create policy "expired files of my families" on public.expired_files for select to authenticated
  using (public.is_family_member(family_id));
revoke all on public.expired_files from anon, authenticated;
grant select on public.expired_files to authenticated;

create or replace function public.push_records(p_family_id uuid, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_member(p_family_id);
  v_row jsonb;
  v_cur public.records%rowtype;
  v_exists boolean;
  v_out jsonb := '[]'::jsonb;
  v_id text;
  v_kind text;
  v_base bigint;
  v_purge boolean;
  v_visible uuid;
  v_seq bigint;
  v_activity boolean := false;
  v_deleted timestamptz;
  v_files jsonb;
begin
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 200 then
    raise exception 'Send between 1 and 200 records at a time' using errcode = '22023';
  end if;
  -- One writer per family at a time, so sequence numbers follow commit order within a family.
  perform pg_advisory_xact_lock(hashtextextended(p_family_id::text, 7));

  for v_row in select value from jsonb_array_elements(p_rows) loop
    v_id := v_row ->> 'id';
    v_kind := v_row ->> 'kind';
    v_base := (v_row ->> 'base_seq')::bigint;
    v_purge := coalesce((v_row ->> 'purge')::boolean, false);
    v_visible := nullif(v_row ->> 'visible_to', '')::uuid;
    -- In "Recently deleted" since then (null: not deleted), and the paper's file ids: what the server
    -- needs to expire it after 30 days even if no device opens the app again (report M8).
    v_deleted := nullif(v_row ->> 'deleted_at', '')::timestamptz;
    v_files := case when v_deleted is not null and jsonb_typeof(v_row -> 'file_ids') = 'array' and jsonb_array_length(v_row -> 'file_ids') <= 100
                    then v_row -> 'file_ids' end;
    if v_id is null or length(v_id) = 0 or length(v_id) > 100 then
      raise exception 'A record id is missing or too long' using errcode = '22023';
    end if;

    select * into v_cur from public.records r where r.family_id = p_family_id and r.id = v_id for update;
    v_exists := found;

    if v_exists then
      if v_cur.visible_to is not null and v_cur.visible_to <> v_me then
        v_out := v_out || jsonb_build_array(jsonb_build_object('id', v_id, 'status', 'forbidden'));
        continue;
      end if;
      if v_cur.purged or v_base is distinct from v_cur.seq then
        v_out := v_out || jsonb_build_array(jsonb_build_object('id', v_id, 'status', 'conflict', 'current', jsonb_build_object(
          'id', v_cur.id, 'kind', v_cur.kind, 'visible', true, 'key_ref', v_cur.key_ref, 'key_box', v_cur.key_box,
          'data_box', v_cur.data_box, 'purged', v_cur.purged, 'seq', v_cur.seq,
          'updated_at', v_cur.updated_at, 'updated_by', v_cur.updated_by)));
        continue;
      end if;
    elsif v_base is not null then
      -- The device saw this record, but it is gone (its only reader left the family).
      v_out := v_out || jsonb_build_array(jsonb_build_object('id', v_id, 'status', 'gone'));
      continue;
    end if;

    v_seq := nextval('public.records_seq');

    if v_purge then
      if not v_exists then
        v_out := v_out || jsonb_build_array(jsonb_build_object('id', v_id, 'status', 'gone'));
        continue;
      end if;
      update public.records r
        set purged = true, visible_to = null, key_ref = null, key_box = null, data_box = null,
            deleted_at = null, deleted_files = null,
            seq = v_seq, updated_at = now(), updated_by = v_me
        where r.family_id = p_family_id and r.id = v_id;
    else
      if v_exists and v_kind is distinct from v_cur.kind then
        raise exception 'A record cannot change its kind' using errcode = '22023';
      end if;
      if v_visible is not null and not exists (
        select 1 from public.family_members m where m.family_id = p_family_id and m.user_id = v_visible
      ) then
        raise exception 'A private record must belong to someone in the family' using errcode = '22023';
      end if;
      if v_exists then
        update public.records r
          set visible_to = v_visible, key_ref = v_row ->> 'key_ref', key_box = v_row ->> 'key_box',
              data_box = v_row ->> 'data_box', deleted_at = v_deleted, deleted_files = v_files,
              seq = v_seq, updated_at = now(), updated_by = v_me
          where r.family_id = p_family_id and r.id = v_id;
      else
        insert into public.records (family_id, id, kind, visible_to, key_ref, key_box, data_box, deleted_at, deleted_files, seq, updated_by)
          values (p_family_id, v_id, v_kind, v_visible, v_row ->> 'key_ref', v_row ->> 'key_box', v_row ->> 'data_box', v_deleted, v_files, v_seq, v_me);
        if v_kind = 'activity' then
          v_activity := true;
        end if;
      end if;
    end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object('id', v_id, 'status', 'ok', 'seq', v_seq));
  end loop;

  -- The activity list keeps the latest 500 entries per family.
  if v_activity then
    delete from public.records r
      where r.family_id = p_family_id and r.kind = 'activity' and r.seq <= (
        select a.seq from public.records a
        where a.family_id = p_family_id and a.kind = 'activity'
        order by a.seq desc offset 500 limit 1
      );
  end if;

  return v_out;
end;
$$;


-- Expires what has been in Recently deleted for over 32 days. Run daily by pg_cron, as the database owner.
create function public.purge_expired_records()
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_family uuid;
  v_count int := 0;
  v_n int;
begin
  for v_family in
    select distinct r.family_id from public.records r
    where r.deleted_at < now() - interval '32 days' and not r.purged
  loop
    -- The same lock as push_records: sequence numbers keep following commit order within a family.
    perform pg_advisory_xact_lock(hashtextextended(v_family::text, 7));
    insert into public.expired_files (family_id, file_id)
      select r.family_id, f.value
      from public.records r cross join lateral jsonb_array_elements_text(coalesce(r.deleted_files, '[]'::jsonb)) f
      where r.family_id = v_family and r.deleted_at < now() - interval '32 days' and not r.purged
      on conflict do nothing;
    update public.records r
      set purged = true, visible_to = null, key_ref = null, key_box = null, data_box = null,
          deleted_at = null, deleted_files = null,
          seq = nextval('public.records_seq'), updated_at = now(), updated_by = null
      where r.family_id = v_family and r.deleted_at < now() - interval '32 days' and not r.purged;
    get diagnostics v_n = row_count;
    v_count := v_count + v_n;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.purge_expired_records() from public, anon, authenticated;

-- A device removed these files from storage: they leave the list.
create function public.clear_expired_files(p_family_id uuid, p_file_ids text[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.require_member(p_family_id);
  delete from public.expired_files where family_id = p_family_id and file_id = any (p_file_ids);
end;
$$;
revoke all on function public.clear_expired_files(uuid, text[]) from public, anon, authenticated;
grant execute on function public.clear_expired_files(uuid, text[]) to authenticated;

-- Daily, at a quiet hour (03:17 UTC).
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
select cron.schedule('almari-expire-deleted', '17 3 * * *', 'select public.purge_expired_records()');
