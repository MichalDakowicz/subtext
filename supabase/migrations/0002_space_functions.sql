-- =============================================================================
-- Subtext — Space changes that must happen as a whole
-- Migration: 0002_space_functions.sql
-- Only adds functions: no table or row changes, so the version before keeps working.
-- All run as the caller (security invoker), so the RLS policies of 0001 apply.
--
-- Way back:
--   drop function if exists public.create_space(text, jsonb);
--   drop function if exists public.add_space_title(uuid, jsonb);
--   drop function if exists public.update_space_title(uuid, uuid, jsonb);
--   drop function if exists public.delete_space_title(uuid, uuid);
--   drop function if exists public.visible_space_counts();
-- =============================================================================

begin;

-- Space + titles + progress markers, or nothing. Returns the space row with `space_titles` and `viewing_progress` in it.
create or replace function public.create_space(p_name text, p_titles jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_space public.spaces;
begin
  if jsonb_typeof(p_titles) is distinct from 'array' or jsonb_array_length(p_titles) = 0 then
    raise exception 'a space needs at least one title' using errcode = '22023';
  end if;

  insert into public.spaces (user_id, name, mode)
  values (v_user_id, p_name, 'prepare')
  returning * into v_space;

  insert into public.space_titles (
    space_id, user_id, title, media_type, release_year, watch_order,
    total_seasons, episode_counts, tmdb_id, tvmaze_id, wikipedia_slug
  )
  select
    v_space.id, v_user_id, t.title, t.media_type, t.release_year, coalesce(t.watch_order, 0),
    coalesce(t.total_seasons, 0), coalesce(t.episode_counts, '{}'::jsonb), t.tmdb_id, t.tvmaze_id, t.wikipedia_slug
  from jsonb_to_recordset(p_titles) as t(
    title text, media_type text, release_year integer, watch_order integer,
    total_seasons integer, episode_counts jsonb, tmdb_id integer, tvmaze_id integer, wikipedia_slug text
  );

  insert into public.viewing_progress (space_id, title_id, user_id, status, season, episode)
  select v_space.id, st.id, v_user_id, 'not_started', 0, 0
  from public.space_titles st
  where st.space_id = v_space.id;

  return to_jsonb(v_space) || jsonb_build_object(
    'space_titles', (
      select jsonb_agg(to_jsonb(st) order by st.watch_order)
      from public.space_titles st where st.space_id = v_space.id
    ),
    'viewing_progress', (
      select jsonb_agg(to_jsonb(vp))
      from public.viewing_progress vp where vp.space_id = v_space.id
    )
  );
end;
$$;

-- Title + progress marker, or nothing. Null when the space does not exist or is not the caller's.
create or replace function public.add_space_title(p_space_id uuid, p_title jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_title public.space_titles;
  v_progress public.viewing_progress;
begin
  -- Also locks the space, so two titles added at once do not get the same place in the watch order.
  update public.spaces set updated_at = now() where id = p_space_id and user_id = v_user_id;
  if not found then
    return null;
  end if;

  insert into public.space_titles (
    space_id, user_id, title, media_type, release_year, watch_order,
    total_seasons, episode_counts, tmdb_id, tvmaze_id, wikipedia_slug
  )
  select
    p_space_id, v_user_id, t.title, t.media_type, t.release_year,
    coalesce(
      t.watch_order,
      (select coalesce(max(st.watch_order) + 1, 0) from public.space_titles st where st.space_id = p_space_id)
    ),
    coalesce(t.total_seasons, 0), coalesce(t.episode_counts, '{}'::jsonb), t.tmdb_id, t.tvmaze_id, t.wikipedia_slug
  from jsonb_to_record(p_title) as t(
    title text, media_type text, release_year integer, watch_order integer,
    total_seasons integer, episode_counts jsonb, tmdb_id integer, tvmaze_id integer, wikipedia_slug text
  )
  returning * into v_title;

  insert into public.viewing_progress (space_id, title_id, user_id, status, season, episode)
  values (p_space_id, v_title.id, v_user_id, 'not_started', 0, 0)
  returning * into v_progress;

  return jsonb_build_object('title', to_jsonb(v_title), 'progress', to_jsonb(v_progress));
end;
$$;

-- Changes the fields that are in p_changes (null clears one) and moves the space up in the list. Null when there is no such title.
-- Locks the space before the title, in the same order as delete_space_title, so the two cannot block each other.
create or replace function public.update_space_title(p_space_id uuid, p_title_id uuid, p_changes jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_title public.space_titles;
begin
  perform 1 from public.spaces where id = p_space_id and user_id = auth.uid() for update;
  if not found then
    return null;
  end if;

  select * into v_title from public.space_titles where id = p_title_id and space_id = p_space_id for update;
  if not found then
    return null;
  end if;

  v_title := jsonb_populate_record(v_title, p_changes);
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
  update public.spaces set updated_at = now() where id = p_space_id;
  return to_jsonb(v_title);
end;
$$;

-- 'deleted' | 'last_title' | 'not_found'. The lock on the space keeps two deletes at once from both seeing the other title.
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

  delete from public.space_titles where id = p_title_id and space_id = p_space_id;
  update public.spaces set updated_at = now() where id = p_space_id;
  return 'deleted';
end;
$$;

-- What a space card may say about its content. The same rule as filterSpoilerSafeGraph in packages/shared:
-- an entity is visible once its debut or any of its facts is at or before the progress marker of that title.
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
      )
      or exists (
        select 1 from public.entity_facts f
        join marker m on m.title_id = f.source_title_id
        where f.entity_id = e.id and (f.source_season, f.source_episode) <= (m.season, m.episode)
      )
    )
  group by e.space_id;
$$;

-- Postgres lets everybody run a new function, and Supabase adds anon by default.
revoke all on function public.create_space(text, jsonb) from public, anon;
revoke all on function public.add_space_title(uuid, jsonb) from public, anon;
revoke all on function public.update_space_title(uuid, uuid, jsonb) from public, anon;
revoke all on function public.delete_space_title(uuid, uuid) from public, anon;
revoke all on function public.visible_space_counts() from public, anon;
grant execute on function public.create_space(text, jsonb) to authenticated;
grant execute on function public.add_space_title(uuid, jsonb) to authenticated;
grant execute on function public.update_space_title(uuid, uuid, jsonb) to authenticated;
grant execute on function public.delete_space_title(uuid, uuid) to authenticated;
grant execute on function public.visible_space_counts() to authenticated;

-- PostgREST finds new functions only after it reads the schema again.
notify pgrst, 'reload schema';

commit;
