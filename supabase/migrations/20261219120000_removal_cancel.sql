-- The person a removal is about cannot cancel it (19 Dec 2026). They could undo every request to
-- remove them, so nobody could ever be removed against their will. The one who asked, or any
-- other member, still can.
create or replace function public.cancel_removal(p_family_id uuid, p_user_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := public.require_member(p_family_id);
begin
  if p_user_id = v_me then
    raise exception 'Only another member can cancel a request to remove you' using errcode = '42501';
  end if;
  delete from public.removal_requests where family_id = p_family_id and user_id = p_user_id;
end;
$$;
