-- =============================================================================
-- Subtext — Read and change the content of a space as a whole
-- Migration: 0003_space_content.sql
-- Only adds functions and triggers: no table or row changes, so the version before keeps working.
-- With the triggers `spaces.updated_at` changes with everything in the space. It is the version of its content.
-- All run as the caller (security invoker), so the RLS policies of 0001 apply.
--
-- Way back (first the server version that calls them):
--   drop function if exists public.change_space_content(uuid, timestamptz, jsonb);
--   drop function if exists public.space_content(uuid);
--   drop function if exists public.touch_space() cascade;  -- takes its six triggers with it
-- =============================================================================

begin;

-- Before the row and not after it: an insert then locks the space before its foreign keys lock other rows.
-- An update or delete has its own row locked already. A writer that does those beside change_space_content has to lock
-- the space first (select ... for update), or the two can block each other and Postgres stops one of them.
-- now() stays the same in a transaction, so a batch writes the space only once.
create or replace function public.touch_space()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row record;
begin
  if tg_op = 'DELETE' then
    v_row := old;
  else
    v_row := new;
  end if;
  update public.spaces set updated_at = now()
  where id = v_row.space_id and updated_at is distinct from now();
  return v_row;
end;
$$;

create or replace trigger bump_space_on_viewing_progress
  before insert or update or delete on public.viewing_progress
  for each row execute function public.touch_space();

create or replace trigger bump_space_on_entities
  before insert or update or delete on public.entities
  for each row execute function public.touch_space();

create or replace trigger bump_space_on_entity_facts
  before insert or update or delete on public.entity_facts
  for each row execute function public.touch_space();

create or replace trigger bump_space_on_edges
  before insert or update or delete on public.edges
  for each row execute function public.touch_space();

create or replace trigger bump_space_on_timeline_beats
  before insert or update or delete on public.timeline_beats
  for each row execute function public.touch_space();

create or replace trigger bump_space_on_space_briefings
  before insert or update or delete on public.space_briefings
  for each row execute function public.touch_space();

-- Everything in a space, also what is past the progress marker: only for the spoiler gate of the server.
-- One statement, so marker and rows belong together, and one value, so the row limit of the API does not cut it off.
-- Null when the space does not exist or is not the caller's.
create or replace function public.space_content(p_space_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select to_jsonb(s) || jsonb_build_object(
    'space_titles', (
      select coalesce(jsonb_agg(to_jsonb(r) order by r.watch_order, r.id), '[]'::jsonb)
      from public.space_titles r where r.space_id = s.id
    ),
    'viewing_progress', (
      select coalesce(jsonb_agg(to_jsonb(r) order by r.title_id), '[]'::jsonb)
      from public.viewing_progress r where r.space_id = s.id
    ),
    'entities', (
      select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at, r.id), '[]'::jsonb)
      from public.entities r where r.space_id = s.id
    ),
    'entity_facts', (
      select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at, r.id), '[]'::jsonb)
      from public.entity_facts r where r.space_id = s.id
    ),
    'edges', (
      select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at, r.id), '[]'::jsonb)
      from public.edges r where r.space_id = s.id
    ),
    'timeline_beats', (
      select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at, r.id), '[]'::jsonb)
      from public.timeline_beats r where r.space_id = s.id
    ),
    'space_briefings', (
      select coalesce(jsonb_agg(to_jsonb(r) order by r.id), '[]'::jsonb)
      from public.space_briefings r where r.space_id = s.id
    )
  )
  from public.spaces s
  where s.id = p_space_id and s.user_id = (select auth.uid());
$$;

-- Applies all changes or none, but only while the space is still at the version the server decided on.
-- p_changes: [{ "table", "action": "insert" | "update" | "delete", "id", "values": { column: value } }]
-- Returns the content afterwards. Null when nothing was done: the space is gone, not the caller's, or has a newer version.
create or replace function public.change_space_content(p_space_id uuid, p_version timestamptz, p_changes jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_change jsonb;
  v_table text;
  v_id uuid;
  v_values jsonb;
  v_columns text;
begin
  -- Waits for another writer, and then compares with the version that one left.
  perform 1 from public.spaces
  where id = p_space_id and user_id = v_user_id and updated_at = p_version
  for update;
  if not found then
    return null;
  end if;

  for v_change in select value from jsonb_array_elements(p_changes) loop
    v_table := v_change ->> 'table';
    v_id := (v_change ->> 'id')::uuid;
    v_values := v_change -> 'values';
    if v_table is null or v_table not in ('viewing_progress', 'entities', 'entity_facts', 'edges', 'timeline_beats') then
      raise exception 'this table cannot be changed here' using errcode = '22023';
    end if;
    if v_change ->> 'action' = 'insert' then
      v_values := v_values || jsonb_build_object('id', v_id, 'space_id', p_space_id, 'user_id', v_user_id);
    end if;
    select string_agg(quote_ident(key), ', ') into v_columns from jsonb_object_keys(v_values) as key;

    case v_change ->> 'action'
      when 'insert' then
        execute format(
          'insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1)',
          v_table, v_columns
        ) using v_values;
      when 'update' then
        execute format(
          'update public.%1$I set (%2$s) = (select %2$s from jsonb_populate_record(null::public.%1$I, $1))
           where id = $2 and space_id = $3',
          v_table, v_columns
        ) using v_values, v_id, p_space_id;
      when 'delete' then
        execute format('delete from public.%I where id = $1 and space_id = $2', v_table) using v_id, p_space_id;
    end case;
  end loop;

  return public.space_content(p_space_id);
end;
$$;

-- Postgres lets everybody run a new function, and Supabase adds anon by default.
revoke all on function public.space_content(uuid) from public, anon;
revoke all on function public.change_space_content(uuid, timestamptz, jsonb) from public, anon;
grant execute on function public.space_content(uuid) to authenticated;
grant execute on function public.change_space_content(uuid, timestamptz, jsonb) to authenticated;

-- PostgREST finds new functions only after it reads the schema again.
notify pgrst, 'reload schema';

commit;
