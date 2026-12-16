-- QA report H8 (14 Dec 2026): anyone could pause anyone's password sign-in.
--
-- The "five wrong passwords" pause was counted by functions that visitors who are not
-- signed in had to be allowed to call (the count happens before a sign-in succeeds).
-- So anyone with the public key could call note_sign_in_failure five times for any
-- email and keep that person's password sign-in paused, 30 minutes at a time. And it
-- protected nothing: a script that talks to Supabase Auth directly was never paused.
--
-- Supabase Auth cannot consult this table before checking a password on our plan, so
-- a real per-email pause is not possible here. Guessing is held back instead by Supabase
-- Auth's own limit on sign-in attempts per IP address (Authentication -> Rate Limits).
-- The pause, its table and its functions go.
--
-- Safe with older app versions: they call these functions inside try/catch and carry
-- on when the call fails.

-- Deleting an account also cleared its row in the table: the same function, without that line,
-- before the table goes (create or replace keeps who may run it).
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
  delete from auth.users where id = v_me;
end;
$$;

drop function if exists public.sign_in_status(text);
drop function if exists public.note_sign_in_failure(text);
drop function if exists public.clear_sign_in_failures();
drop table if exists public.sign_in_failures;
