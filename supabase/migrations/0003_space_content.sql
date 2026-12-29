-- =============================================================================
-- Subtext — Read and change the content of a space as a whole
-- Migration: 0003_space_content.sql
-- Adds functions and triggers, and replaces three functions of 0002 with the same arguments and answers.
-- No table or row changes, so the version before keeps working.
-- With the triggers `spaces.updated_at` changes with everything in the space. It is the version of its content.
-- All run as the caller (security invoker), so the RLS policies of 0001 apply.
--
-- Way back (first the server version that calls them):
--   drop function if exists public.change_space_content(uuid, timestamptz, jsonb, uuid);
--   drop function if exists public.space_content(uuid, uuid);
--   drop function if exists public.touch_space() cascade;  -- takes its six triggers with it
--   and run 0002_space_functions.sql again: it puts its own version of the three functions back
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
-- p_user_id is for the service role, which row-level security does not stop. For a signed-in caller it changes nothing.
create or replace function public.space_content(p_space_id uuid, p_user_id uuid default null)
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
  where s.id = p_space_id and s.user_id = coalesce((select auth.uid()), p_user_id);
$$;

-- Applies all changes or none, but only while the space is still at the version the server decided on.
-- p_changes: [{ "table", "action": "insert" | "update" | "delete", "id", "values": { column: value } }]
-- p_user_id is the same as in space_content. Returns the content afterwards. Null when nothing was done: the space is gone, not the caller's, or has a newer version.
create or replace function public.change_space_content(
  p_space_id uuid, p_version timestamptz, p_changes jsonb, p_user_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := coalesce(auth.uid(), p_user_id);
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
    if v_table is null or v_table not in (
      'viewing_progress', 'entities', 'entity_facts', 'edges', 'timeline_beats', 'space_briefings'
    ) then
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

  return public.space_content(p_space_id, v_user_id);
end;
$$;

-- As in 0002, and: "watched" means what there was when the user said so. When a watched series gets more seasons or
-- episodes, the marker goes to the last episode known before, or everything new would be visible at once.
-- Filling in a number that nobody had entered yet is not more.
create or replace function public.update_space_title(p_space_id uuid, p_title_id uuid, p_changes jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_before public.space_titles;
  v_title public.space_titles;
  v_last_season integer;
  v_last_episode integer;
  v_has_more boolean;
begin
  perform 1 from public.spaces where id = p_space_id and user_id = auth.uid() for update;
  if not found then
    return null;
  end if;

  select * into v_before from public.space_titles where id = p_title_id and space_id = p_space_id for update;
  if not found then
    return null;
  end if;

  v_title := jsonb_populate_record(v_before, p_changes);
  update public.space_titles
  set title = v_title.title,
      release_year = v_title.release_year,
      watch_order = v_title.watch_order,
      total_seasons = v_title.total_seasons,
      episode_counts = v_title.episode_counts,
      tvmaze_id = v_title.tvmaze_id,
      wikipedia_slug = v_title.wikipedia_slug
  where id = p_title_id
  returning * into v_title;

  if v_title.media_type = 'tv' then
    with counts as (
      select t.is_new, c.key::integer as season, max(c.value::integer) as episodes
      from (values (false, v_before.episode_counts), (true, v_title.episode_counts)) as t(is_new, counts),
        jsonb_each_text(t.counts) as c
      where c.key ~ '^\d{1,4}$' and c.value ~ '^[1-9]\d{0,3}$'
      group by t.is_new, c.key::integer
    ),
    last_season as (
      select
        greatest(v_before.total_seasons, (select max(season) from counts where not is_new)) as before,
        greatest(v_title.total_seasons, (select max(season) from counts where is_new)) as after
    )
    select
      l.before,
      -- Nobody knew how long the last season was: what the edit says about it, or all of it.
      coalesce(
        (select episodes from counts where not is_new and season = l.before),
        (select episodes from counts where is_new and season = l.before),
        9998
      ),
      l.before > 0 and (
        l.after > l.before
        or exists (
          select 1 from counts o join counts n on n.season = o.season and n.is_new
          where not o.is_new and n.episodes > o.episodes
        )
      )
    into v_last_season, v_last_episode, v_has_more
    from last_season l;

    if v_has_more then
      update public.viewing_progress
      set status = 'in_progress', season = v_last_season, episode = v_last_episode
      where title_id = p_title_id and space_id = p_space_id and status = 'watched';
    end if;
  end if;

  update public.spaces set updated_at = now() where id = p_space_id;
  return to_jsonb(v_title);
end;
$$;

-- As in 0002, and: an entity that also has a fact in another title stays. Its debut moves to the earliest of them, and
-- the texts that describe the debut in the removed title go.
create or replace function public.delete_space_title(p_space_id uuid, p_title_id uuid)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform 1 from public.spaces where id = p_space_id and user_id = auth.uid() for update;
  if not found or not exists (
    select 1 from public.space_titles where id = p_title_id and space_id = p_space_id
  ) then
    return 'not_found';
  end if;

  if not exists (
    select 1 from public.space_titles where space_id = p_space_id and id <> p_title_id
  ) then
    return 'last_title';
  end if;

  update public.entities e
  set debut_title_id = first.source_title_id,
      debut_season = first.source_season,
      debut_episode = first.source_episode,
      subtitle = null,
      department = null
  from (
    -- The order of the server's spoiler gate: specials are the last to be seen.
    select distinct on (f.entity_id) f.entity_id, f.source_title_id, f.source_season, f.source_episode
    from public.entity_facts f
    join public.space_titles t on t.id = f.source_title_id
    where f.space_id = p_space_id and f.source_title_id <> p_title_id
    order by f.entity_id, t.watch_order, t.id,
      (f.source_season = 0 and f.source_episode > 0), f.source_season, f.source_episode
  ) first
  where e.id = first.entity_id and e.space_id = p_space_id and e.debut_title_id = p_title_id;

  delete from public.space_titles where id = p_title_id and space_id = p_space_id;
  update public.spaces set updated_at = now() where id = p_space_id;
  return 'deleted';
end;
$$;

-- As in 0002, and: a special (season 0, episode above 0) is visible only when the series is marked watched, because
-- nobody knows when it is seen. (0, 0) is still what is known before watching.
create or replace function public.visible_space_counts()
returns table (space_id uuid, entity_count integer, cast_count integer)
language sql
stable
security invoker
set search_path = ''
as $$
  with marker as (
    select
      vp.title_id,
      vp.status = 'watched' as is_watched,
      case when vp.status = 'not_started' then 0
           when vp.status = 'watched' then case st.media_type when 'movie' then 1 else 9999 end
           else vp.season end as season,
      case when vp.status = 'not_started' then 0
           when vp.status = 'watched' then case st.media_type when 'movie' then 1 else 9999 end
           else vp.episode end as episode
    from public.viewing_progress vp
    join public.space_titles st on st.id = vp.title_id
    where vp.user_id = (select auth.uid())
  )
  select e.space_id, count(*)::integer, (count(*) filter (where e.kind = 'character'))::integer
  from public.entities e
  where e.user_id = (select auth.uid())
    and (
      exists (
        select 1 from marker m
        where m.title_id = e.debut_title_id and (e.debut_season, e.debut_episode) <= (m.season, m.episode)
          and (e.debut_season > 0 or e.debut_episode = 0 or m.is_watched)
      )
      or exists (
        select 1 from public.entity_facts f
        join marker m on m.title_id = f.source_title_id
        where f.entity_id = e.id and (f.source_season, f.source_episode) <= (m.season, m.episode)
          and (f.source_season > 0 or f.source_episode = 0 or m.is_watched)
      )
    )
  group by e.space_id;
$$;

-- Postgres lets everybody run a new function, and Supabase adds anon by default.
-- The three replaced ones keep the rights 0002 gave them.
revoke all on function public.space_content(uuid, uuid) from public, anon;
revoke all on function public.change_space_content(uuid, timestamptz, jsonb, uuid) from public, anon;
grant execute on function public.space_content(uuid, uuid) to authenticated, service_role;
grant execute on function public.change_space_content(uuid, timestamptz, jsonb, uuid) to authenticated, service_role;

-- PostgREST finds new functions only after it reads the schema again.
notify pgrst, 'reload schema';

commit;
