-- =============================================================================
-- Subtext — Create a space for the user of an access token
-- Migration: 0004_mcp_create_space.sql
-- Only adds a function: no table or row changes, so the version before keeps working.
-- It has the name of the one in 0002 and one argument more. PostgREST chooses by the names of the arguments.
--
-- Way back (first the server version that calls it):
--   drop function if exists public.create_space(text, jsonb, uuid);
-- =============================================================================

begin;

-- For the service role, which has no user of its own: acts as p_user_id until the end of this transaction, and lets the
-- function of 0002 do the work. Nobody else may run it, because the caller says who the user is.
create or replace function public.create_space(p_name text, p_titles jsonb, p_user_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  return public.create_space(p_name, p_titles);
end;
$$;

revoke all on function public.create_space(text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.create_space(text, jsonb, uuid) to service_role;
-- What it calls. Supabase grants this by default, 0002 did not say it.
grant execute on function public.create_space(text, jsonb) to service_role;

-- PostgREST finds new functions only after it reads the schema again.
notify pgrst, 'reload schema';

commit;
