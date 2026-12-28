-- =============================================================================
-- Subtext — Initial Postgres Schema, Cross-Tenant Integrity & Row-Level Security
-- Migration: 0001_init.sql
-- Target: PostgreSQL 15+ (Self-hosted Supabase)
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Extensions
-- -----------------------------------------------------------------------------
create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 2. Trigger Functions (Timestamp Maintenance & Cross-Space Tenant Integrity)
-- -----------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.prevent_user_id_change()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'user_id is immutable once created'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function public.prevent_space_id_change()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.space_id is distinct from old.space_id then
    raise exception 'space_id is immutable once created'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function public.enforce_space_owner()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_check_space boolean := true;
begin
  if tg_op = 'UPDATE' then
    v_check_space := (
      new.space_id is distinct from old.space_id
      or new.user_id is distinct from old.user_id
    );
  end if;

  if v_check_space then
    if not exists (
      select 1
      from public.spaces s
      where s.id = new.space_id
        and s.user_id = new.user_id
    ) then
      raise exception 'space_id % does not belong to user_id %', new.space_id, new.user_id
        using errcode = '23503';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.enforce_space_title_scope()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_check_space boolean := true;
  v_check_title boolean := true;
begin
  if tg_op = 'UPDATE' then
    v_check_space := (
      new.space_id is distinct from old.space_id
      or new.user_id is distinct from old.user_id
    );
    v_check_title := (
      new.title_id is distinct from old.title_id
      or new.space_id is distinct from old.space_id
    );
  end if;

  if v_check_space then
    if not exists (
      select 1
      from public.spaces s
      where s.id = new.space_id
        and s.user_id = new.user_id
    ) then
      raise exception 'space_id % does not belong to user_id %', new.space_id, new.user_id
        using errcode = '23503';
    end if;
  end if;

  if v_check_title then
    if not exists (
      select 1
      from public.space_titles st
      where st.id = new.title_id
        and st.space_id = new.space_id
    ) then
      raise exception 'title_id % does not belong to space_id %', new.title_id, new.space_id
        using errcode = '23503';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.enforce_entities_scope()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_check_space boolean := true;
  v_check_debut_title boolean := true;
begin
  if tg_op = 'UPDATE' then
    v_check_space := (
      new.space_id is distinct from old.space_id
      or new.user_id is distinct from old.user_id
    );
    v_check_debut_title := (
      new.debut_title_id is distinct from old.debut_title_id
      or new.space_id is distinct from old.space_id
    );
  end if;

  if v_check_space then
    if not exists (
      select 1
      from public.spaces s
      where s.id = new.space_id
        and s.user_id = new.user_id
    ) then
      raise exception 'space_id % does not belong to user_id %', new.space_id, new.user_id
        using errcode = '23503';
    end if;
  end if;

  if v_check_debut_title then
    if not exists (
      select 1
      from public.space_titles st
      where st.id = new.debut_title_id
        and st.space_id = new.space_id
    ) then
      raise exception 'debut_title_id % does not belong to space_id %', new.debut_title_id, new.space_id
        using errcode = '23503';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.enforce_entity_facts_scope()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_check_space boolean := true;
  v_check_entity boolean := true;
  v_check_source_title boolean := true;
begin
  if tg_op = 'UPDATE' then
    v_check_space := (
      new.space_id is distinct from old.space_id
      or new.user_id is distinct from old.user_id
    );
    v_check_entity := (
      new.entity_id is distinct from old.entity_id
      or new.space_id is distinct from old.space_id
    );
    v_check_source_title := (
      new.source_title_id is distinct from old.source_title_id
      or new.space_id is distinct from old.space_id
    );
  end if;

  if v_check_space then
    if not exists (
      select 1
      from public.spaces s
      where s.id = new.space_id
        and s.user_id = new.user_id
    ) then
      raise exception 'space_id % does not belong to user_id %', new.space_id, new.user_id
        using errcode = '23503';
    end if;
  end if;

  if v_check_entity then
    if not exists (
      select 1
      from public.entities e
      where e.id = new.entity_id
        and e.space_id = new.space_id
    ) then
      raise exception 'entity_id % does not belong to space_id %', new.entity_id, new.space_id
        using errcode = '23503';
    end if;
  end if;

  if v_check_source_title then
    if not exists (
      select 1
      from public.space_titles st
      where st.id = new.source_title_id
        and st.space_id = new.space_id
    ) then
      raise exception 'source_title_id % does not belong to space_id %', new.source_title_id, new.space_id
        using errcode = '23503';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.enforce_edges_scope()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_check_space boolean := true;
  v_check_from_entity boolean := true;
  v_check_to_entity boolean := true;
  v_check_source_title boolean := true;
begin
  if tg_op = 'UPDATE' then
    v_check_space := (
      new.space_id is distinct from old.space_id
      or new.user_id is distinct from old.user_id
    );
    v_check_from_entity := (
      new.from_entity_id is distinct from old.from_entity_id
      or new.space_id is distinct from old.space_id
    );
    v_check_to_entity := (
      new.to_entity_id is distinct from old.to_entity_id
      or new.space_id is distinct from old.space_id
    );
    v_check_source_title := (
      new.source_title_id is distinct from old.source_title_id
      or new.space_id is distinct from old.space_id
    );
  end if;

  if v_check_space then
    if not exists (
      select 1
      from public.spaces s
      where s.id = new.space_id
        and s.user_id = new.user_id
    ) then
      raise exception 'space_id % does not belong to user_id %', new.space_id, new.user_id
        using errcode = '23503';
    end if;
  end if;

  if v_check_from_entity then
    if not exists (
      select 1
      from public.entities e
      where e.id = new.from_entity_id
        and e.space_id = new.space_id
    ) then
      raise exception 'from_entity_id % does not belong to space_id %', new.from_entity_id, new.space_id
        using errcode = '23503';
    end if;
  end if;

  if v_check_to_entity then
    if not exists (
      select 1
      from public.entities e
      where e.id = new.to_entity_id
        and e.space_id = new.space_id
    ) then
      raise exception 'to_entity_id % does not belong to space_id %', new.to_entity_id, new.space_id
        using errcode = '23503';
    end if;
  end if;

  if v_check_source_title then
    if not exists (
      select 1
      from public.space_titles st
      where st.id = new.source_title_id
        and st.space_id = new.space_id
    ) then
      raise exception 'source_title_id % does not belong to space_id %', new.source_title_id, new.space_id
        using errcode = '23503';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.enforce_timeline_beats_scope()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_check_space boolean := true;
  v_check_title boolean := true;
  v_check_cause boolean := false;
begin
  if tg_op = 'INSERT' then
    v_check_cause := (new.cause_beat_id is not null);
  elsif tg_op = 'UPDATE' then
    v_check_space := (
      new.space_id is distinct from old.space_id
      or new.user_id is distinct from old.user_id
    );
    v_check_title := (
      new.title_id is distinct from old.title_id
      or new.space_id is distinct from old.space_id
    );
    v_check_cause := (
      new.cause_beat_id is not null
      and (
        new.cause_beat_id is distinct from old.cause_beat_id
        or new.space_id is distinct from old.space_id
      )
    );
  end if;

  if v_check_space then
    if not exists (
      select 1
      from public.spaces s
      where s.id = new.space_id
        and s.user_id = new.user_id
    ) then
      raise exception 'space_id % does not belong to user_id %', new.space_id, new.user_id
        using errcode = '23503';
    end if;
  end if;

  if v_check_title then
    if not exists (
      select 1
      from public.space_titles st
      where st.id = new.title_id
        and st.space_id = new.space_id
    ) then
      raise exception 'title_id % does not belong to space_id %', new.title_id, new.space_id
        using errcode = '23503';
    end if;
  end if;

  if v_check_cause then
    if not exists (
      select 1
      from public.timeline_beats tb
      where tb.id = new.cause_beat_id
        and tb.space_id = new.space_id
    ) then
      raise exception 'cause_beat_id % does not belong to space_id %', new.cause_beat_id, new.space_id
        using errcode = '23503';
    end if;
  end if;

  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Tables (11 User-Scoped Tables)
-- -----------------------------------------------------------------------------

-- 3.1 spaces
create table public.spaces (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) > 0),
  mode text not null default 'prepare' check (mode in ('prepare', 'debrief')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3.2 space_titles
create table public.space_titles (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  tmdb_id integer check (tmdb_id is null or tmdb_id > 0),
  tvmaze_id integer check (tvmaze_id is null or tvmaze_id > 0),
  wikipedia_slug text check (wikipedia_slug is null or char_length(btrim(wikipedia_slug)) > 0),
  media_type text not null check (media_type in ('movie', 'tv')),
  title text not null check (char_length(btrim(title)) > 0),
  release_year integer,
  watch_order integer not null default 0 check (watch_order >= 0),
  total_seasons integer not null default 0 check (total_seasons >= 0),
  episode_counts jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3.3 viewing_progress
create table public.viewing_progress (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  title_id uuid not null references public.space_titles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'not_started' check (status in ('not_started', 'in_progress', 'watched')),
  season integer not null default 0 check (season >= 0),
  episode integer not null default 0 check (episode >= 0),
  updated_at timestamptz not null default now(),
  constraint viewing_progress_space_title_user_key unique (space_id, title_id, user_id)
);

-- 3.4 entities
create table public.entities (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  dedup_key text not null check (char_length(btrim(dedup_key)) > 0),
  kind text not null check (
    kind in ('character', 'faction', 'place', 'turning_point', 'subtext', 'motif', 'glossary')
  ),
  lane text not null check (
    lane in ('characters', 'factions_places', 'turning_points', 'subtext_motifs', 'glossary')
  ),
  name text not null check (char_length(btrim(name)) > 0),
  subtitle text,
  actor_name text,
  tmdb_person_id integer check (tmdb_person_id is null or tmdb_person_id > 0),
  actor_profile_path text,
  department text,
  debut_title_id uuid not null references public.space_titles(id) on delete cascade,
  debut_season integer not null check (debut_season >= 0),
  debut_episode integer not null check (debut_episode >= 0),
  position_x double precision,
  position_y double precision,
  is_manual boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint entities_space_id_dedup_key_key unique (space_id, dedup_key)
);

-- 3.5 entity_facts
create table public.entity_facts (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities(id) on delete cascade,
  space_id uuid not null references public.spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  dedup_key text not null check (char_length(btrim(dedup_key)) > 0),
  layer text not null check (layer in ('on_screen', 'subtext', 'visual_cue')),
  content text not null check (char_length(btrim(content)) > 0),
  confidence text not null check (confidence in ('confirmed', 'interpretation')),
  source_title_id uuid not null references public.space_titles(id) on delete cascade,
  source_season integer not null check (source_season >= 0),
  source_episode integer not null check (source_episode >= 0),
  source_timestamp text,
  source_url text,
  source_label text,
  is_manual boolean not null default false,
  created_at timestamptz not null default now(),
  constraint entity_facts_space_id_dedup_key_key unique (space_id, dedup_key)
);

-- 3.6 edges
create table public.edges (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  dedup_key text not null check (char_length(btrim(dedup_key)) > 0),
  from_entity_id uuid not null references public.entities(id) on delete cascade,
  to_entity_id uuid not null references public.entities(id) on delete cascade,
  label text not null check (char_length(btrim(label)) > 0),
  explanation text,
  confidence text not null check (confidence in ('confirmed', 'interpretation')),
  source_title_id uuid not null references public.space_titles(id) on delete cascade,
  source_season integer not null check (source_season >= 0),
  source_episode integer not null check (source_episode >= 0),
  source_url text,
  is_manual boolean not null default false,
  created_at timestamptz not null default now(),
  constraint edges_space_id_dedup_key_key unique (space_id, dedup_key),
  constraint edges_no_self_loop_check check (from_entity_id <> to_entity_id)
);

-- 3.7 timeline_beats
create table public.timeline_beats (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  dedup_key text not null check (char_length(btrim(dedup_key)) > 0),
  title_id uuid not null references public.space_titles(id) on delete cascade,
  season integer not null check (season >= 0),
  episode integer not null check (episode >= 0),
  chronology_index double precision not null default 0,
  title text not null check (char_length(btrim(title)) > 0),
  summary text not null check (char_length(btrim(summary)) > 0),
  subtext text,
  cause_beat_id uuid references public.timeline_beats(id) on delete set null,
  linked_entity_ids uuid[] not null default '{}'::uuid[],
  confidence text not null check (confidence in ('confirmed', 'interpretation')),
  source_url text,
  is_manual boolean not null default false,
  created_at timestamptz not null default now(),
  constraint timeline_beats_space_id_dedup_key_key unique (space_id, dedup_key),
  constraint timeline_beats_no_self_cause_check check (cause_beat_id is null or cause_beat_id <> id)
);

-- 3.8 space_briefings
create table public.space_briefings (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title_id uuid not null references public.space_titles(id) on delete cascade,
  season integer not null check (season >= 0),
  episode integer not null check (episode >= 0),
  mode text not null check (mode in ('prepare', 'debrief')),
  summary text not null check (char_length(btrim(summary)) > 0),
  watch_order_notes text,
  spotlight_entity_ids uuid[] not null default '{}'::uuid[],
  source_url text,
  is_manual boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint space_briefings_space_title_coord_mode_key unique (space_id, title_id, season, episode, mode)
);

-- 3.9 user_secrets (server-only AES-256-GCM BYOK & TMDB vault)
create table public.user_secrets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('anthropic', 'openai', 'google', 'tmdb')),
  ciphertext text not null check (char_length(ciphertext) > 0),
  iv text not null check (char_length(iv) > 0),
  auth_tag text not null check (char_length(auth_tag) > 0),
  key_hint text not null check (char_length(btrim(key_hint)) > 0),
  default_model text,
  is_active boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint user_secrets_user_id_provider_key unique (user_id, provider)
);

-- 3.10 mcp_tokens (server-only SHA-256 Bearer PAT store; never stores plaintext stx_* tokens)
create table public.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(btrim(label)) > 0),
  token_hash text not null unique check (
    char_length(btrim(token_hash)) > 0 and token_hash not like 'stx_%'
  ),
  prefix text not null check (char_length(btrim(prefix)) > 0),
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

-- 3.11 research_runs
create table public.research_runs (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  mode text not null check (mode in ('prepare', 'debrief')),
  provider text not null check (char_length(btrim(provider)) > 0),
  model text not null check (char_length(btrim(model)) > 0),
  target_progress jsonb not null default '{}'::jsonb,
  covered_episodes jsonb not null default '[]'::jsonb,
  status text not null default 'queued' check (
    status in ('queued', 'running', 'completed', 'failed')
  ),
  progress_step text,
  summary text,
  error_message text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

-- -----------------------------------------------------------------------------
-- 4. Triggers (updated_at, immutable user_id & space_id, cross-space scope enforcement)
-- -----------------------------------------------------------------------------

-- updated_at triggers on every table carrying updated_at
create trigger set_spaces_updated_at
  before update on public.spaces
  for each row execute function public.set_updated_at();

create trigger set_space_titles_updated_at
  before update on public.space_titles
  for each row execute function public.set_updated_at();

create trigger set_viewing_progress_updated_at
  before update on public.viewing_progress
  for each row execute function public.set_updated_at();

create trigger set_entities_updated_at
  before update on public.entities
  for each row execute function public.set_updated_at();

create trigger set_space_briefings_updated_at
  before update on public.space_briefings
  for each row execute function public.set_updated_at();

create trigger set_user_secrets_updated_at
  before update on public.user_secrets
  for each row execute function public.set_updated_at();

-- Immutable user_id triggers across all 11 tables
create trigger prevent_spaces_user_id_change
  before update on public.spaces
  for each row execute function public.prevent_user_id_change();

create trigger prevent_space_titles_user_id_change
  before update on public.space_titles
  for each row execute function public.prevent_user_id_change();

create trigger prevent_viewing_progress_user_id_change
  before update on public.viewing_progress
  for each row execute function public.prevent_user_id_change();

create trigger prevent_entities_user_id_change
  before update on public.entities
  for each row execute function public.prevent_user_id_change();

create trigger prevent_entity_facts_user_id_change
  before update on public.entity_facts
  for each row execute function public.prevent_user_id_change();

create trigger prevent_edges_user_id_change
  before update on public.edges
  for each row execute function public.prevent_user_id_change();

create trigger prevent_timeline_beats_user_id_change
  before update on public.timeline_beats
  for each row execute function public.prevent_user_id_change();

create trigger prevent_space_briefings_user_id_change
  before update on public.space_briefings
  for each row execute function public.prevent_user_id_change();

create trigger prevent_user_secrets_user_id_change
  before update on public.user_secrets
  for each row execute function public.prevent_user_id_change();

create trigger prevent_mcp_tokens_user_id_change
  before update on public.mcp_tokens
  for each row execute function public.prevent_user_id_change();

create trigger prevent_research_runs_user_id_change
  before update on public.research_runs
  for each row execute function public.prevent_user_id_change();

-- Immutable space_id triggers across all 8 space-scoped child tables
create trigger prevent_space_titles_space_id_change
  before update on public.space_titles
  for each row execute function public.prevent_space_id_change();

create trigger prevent_viewing_progress_space_id_change
  before update on public.viewing_progress
  for each row execute function public.prevent_space_id_change();

create trigger prevent_entities_space_id_change
  before update on public.entities
  for each row execute function public.prevent_space_id_change();

create trigger prevent_entity_facts_space_id_change
  before update on public.entity_facts
  for each row execute function public.prevent_space_id_change();

create trigger prevent_edges_space_id_change
  before update on public.edges
  for each row execute function public.prevent_space_id_change();

create trigger prevent_timeline_beats_space_id_change
  before update on public.timeline_beats
  for each row execute function public.prevent_space_id_change();

create trigger prevent_space_briefings_space_id_change
  before update on public.space_briefings
  for each row execute function public.prevent_space_id_change();

create trigger prevent_research_runs_space_id_change
  before update on public.research_runs
  for each row execute function public.prevent_space_id_change();

-- Cross-table space & owner scope enforcement on all 8 space-scoped child tables
create trigger enforce_space_titles_owner
  before insert or update on public.space_titles
  for each row execute function public.enforce_space_owner();

create trigger enforce_viewing_progress_scope
  before insert or update on public.viewing_progress
  for each row execute function public.enforce_space_title_scope();

create trigger enforce_entities_scope
  before insert or update on public.entities
  for each row execute function public.enforce_entities_scope();

create trigger enforce_entity_facts_scope
  before insert or update on public.entity_facts
  for each row execute function public.enforce_entity_facts_scope();

create trigger enforce_edges_scope
  before insert or update on public.edges
  for each row execute function public.enforce_edges_scope();

create trigger enforce_timeline_beats_scope
  before insert or update on public.timeline_beats
  for each row execute function public.enforce_timeline_beats_scope();

create trigger enforce_space_briefings_scope
  before insert or update on public.space_briefings
  for each row execute function public.enforce_space_title_scope();

create trigger enforce_research_runs_owner
  before insert or update on public.research_runs
  for each row execute function public.enforce_space_owner();

-- -----------------------------------------------------------------------------
-- 5. Indexes (Spoiler-Gate Queries, Tenant Lookups & Foreign Key Cascades)
-- -----------------------------------------------------------------------------

-- spaces
create index spaces_user_id_updated_at_idx
  on public.spaces (user_id, updated_at desc);

-- space_titles
create index space_titles_space_id_user_id_idx
  on public.space_titles (space_id, user_id);
create index space_titles_space_id_watch_order_idx
  on public.space_titles (space_id, watch_order);
create index space_titles_user_id_idx
  on public.space_titles (user_id);

-- viewing_progress
create index viewing_progress_space_id_user_id_idx
  on public.viewing_progress (space_id, user_id);
create index viewing_progress_title_id_idx
  on public.viewing_progress (title_id);
create index viewing_progress_user_id_idx
  on public.viewing_progress (user_id);

-- entities
create index entities_space_id_user_id_idx
  on public.entities (space_id, user_id);
create index entities_space_debut_coord_idx
  on public.entities (space_id, debut_title_id, debut_season, debut_episode);
create index entities_space_lane_idx
  on public.entities (space_id, lane);
create index entities_debut_title_id_idx
  on public.entities (debut_title_id);
create index entities_user_id_idx
  on public.entities (user_id);

-- entity_facts
create index entity_facts_space_id_user_id_idx
  on public.entity_facts (space_id, user_id);
create index entity_facts_entity_id_idx
  on public.entity_facts (entity_id);
create index entity_facts_spoiler_coord_idx
  on public.entity_facts (space_id, source_title_id, source_season, source_episode);
create index entity_facts_source_title_id_idx
  on public.entity_facts (source_title_id);
create index entity_facts_user_id_idx
  on public.entity_facts (user_id);

-- edges
create index edges_space_id_user_id_idx
  on public.edges (space_id, user_id);
create index edges_spoiler_coord_idx
  on public.edges (space_id, source_title_id, source_season, source_episode);
create index edges_from_entity_id_idx
  on public.edges (from_entity_id);
create index edges_to_entity_id_idx
  on public.edges (to_entity_id);
create index edges_source_title_id_idx
  on public.edges (source_title_id);
create index edges_user_id_idx
  on public.edges (user_id);

-- timeline_beats
create index timeline_beats_space_id_user_id_idx
  on public.timeline_beats (space_id, user_id);
create index timeline_beats_spoiler_coord_idx
  on public.timeline_beats (space_id, title_id, season, episode);
create index timeline_beats_space_chronology_idx
  on public.timeline_beats (space_id, chronology_index);
create index timeline_beats_title_id_idx
  on public.timeline_beats (title_id);
create index timeline_beats_cause_beat_id_idx
  on public.timeline_beats (cause_beat_id)
  where cause_beat_id is not null;
create index timeline_beats_user_id_idx
  on public.timeline_beats (user_id);

-- space_briefings
create index space_briefings_space_id_user_id_idx
  on public.space_briefings (space_id, user_id);
create index space_briefings_title_id_idx
  on public.space_briefings (title_id);
create index space_briefings_user_id_idx
  on public.space_briefings (user_id);

-- user_secrets (unique (user_id, provider) already indexes leading user_id)

-- mcp_tokens (unique (token_hash) already indexes token_hash; add active partial & user lookup)
create index mcp_tokens_active_token_hash_idx
  on public.mcp_tokens (token_hash)
  where revoked_at is null;
create index mcp_tokens_user_id_created_at_idx
  on public.mcp_tokens (user_id, created_at desc);

-- research_runs
create index research_runs_space_id_user_id_idx
  on public.research_runs (space_id, user_id);
create index research_runs_space_created_at_idx
  on public.research_runs (space_id, created_at desc);
create index research_runs_user_id_idx
  on public.research_runs (user_id);

-- -----------------------------------------------------------------------------
-- 6. Row-Level Security (RLS) Enablement & Policies
-- -----------------------------------------------------------------------------
-- Note: ENABLE ROW LEVEL SECURITY governs anon and authenticated while allowing
-- the Hono server's scoped service_role helper (and FK cascades) to operate cleanly.

alter table public.spaces enable row level security;
alter table public.space_titles enable row level security;
alter table public.viewing_progress enable row level security;
alter table public.entities enable row level security;
alter table public.entity_facts enable row level security;
alter table public.edges enable row level security;
alter table public.timeline_beats enable row level security;
alter table public.space_briefings enable row level security;
alter table public.user_secrets enable row level security;
alter table public.mcp_tokens enable row level security;
alter table public.research_runs enable row level security;

-- 6.1 spaces policies (authenticated owns row)
create policy "spaces_select_own"
  on public.spaces
  for select
  to authenticated
  using (auth.uid() = user_id);

create policy "spaces_insert_own"
  on public.spaces
  for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy "spaces_update_own"
  on public.spaces
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "spaces_delete_own"
  on public.spaces
  for delete
  to authenticated
  using (auth.uid() = user_id);

-- 6.2 space_titles policies (authenticated owns row AND parent space)
create policy "space_titles_select_own"
  on public.space_titles
  for select
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "space_titles_insert_own"
  on public.space_titles
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "space_titles_update_own"
  on public.space_titles
  for update
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "space_titles_delete_own"
  on public.space_titles
  for delete
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

-- 6.3 viewing_progress policies
create policy "viewing_progress_select_own"
  on public.viewing_progress
  for select
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "viewing_progress_insert_own"
  on public.viewing_progress
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "viewing_progress_update_own"
  on public.viewing_progress
  for update
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "viewing_progress_delete_own"
  on public.viewing_progress
  for delete
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

-- 6.4 entities policies
create policy "entities_select_own"
  on public.entities
  for select
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "entities_insert_own"
  on public.entities
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "entities_update_own"
  on public.entities
  for update
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "entities_delete_own"
  on public.entities
  for delete
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

-- 6.5 entity_facts policies
create policy "entity_facts_select_own"
  on public.entity_facts
  for select
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "entity_facts_insert_own"
  on public.entity_facts
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "entity_facts_update_own"
  on public.entity_facts
  for update
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "entity_facts_delete_own"
  on public.entity_facts
  for delete
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

-- 6.6 edges policies
create policy "edges_select_own"
  on public.edges
  for select
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "edges_insert_own"
  on public.edges
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "edges_update_own"
  on public.edges
  for update
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "edges_delete_own"
  on public.edges
  for delete
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

-- 6.7 timeline_beats policies
create policy "timeline_beats_select_own"
  on public.timeline_beats
  for select
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "timeline_beats_insert_own"
  on public.timeline_beats
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "timeline_beats_update_own"
  on public.timeline_beats
  for update
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "timeline_beats_delete_own"
  on public.timeline_beats
  for delete
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

-- 6.8 space_briefings policies
create policy "space_briefings_select_own"
  on public.space_briefings
  for select
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "space_briefings_insert_own"
  on public.space_briefings
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "space_briefings_update_own"
  on public.space_briefings
  for update
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "space_briefings_delete_own"
  on public.space_briefings
  for delete
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

-- 6.9 research_runs policies
create policy "research_runs_select_own"
  on public.research_runs
  for select
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "research_runs_insert_own"
  on public.research_runs
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "research_runs_update_own"
  on public.research_runs
  for update
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

create policy "research_runs_delete_own"
  on public.research_runs
  for delete
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.spaces s
      where s.id = space_id and s.user_id = auth.uid()
    )
  );

-- 6.10 Server-only vault tables (user_secrets & mcp_tokens)
-- Zero authenticated/anon policies exist here: even if table grants were ever
-- altered, default-deny RLS blocks direct PostgREST access for authenticated JWTs.
create policy "user_secrets_service_role_all"
  on public.user_secrets
  for all
  to service_role
  using (true)
  with check (true);

create policy "mcp_tokens_service_role_all"
  on public.mcp_tokens
  for all
  to service_role
  using (true)
  with check (true);

-- -----------------------------------------------------------------------------
-- 7. Privileges & Defense-in-Depth Access Control
-- -----------------------------------------------------------------------------

-- Strip all default table/sequence privileges (including TRUNCATE/REFERENCES/TRIGGER)
-- from PUBLIC, anon, and authenticated across public schema before explicit CRUD grants
revoke all on all tables in schema public from public;
revoke all on all tables in schema public from anon;
revoke all on all tables in schema public from authenticated;
revoke all on all sequences in schema public from public;
revoke all on all sequences in schema public from anon;
revoke all on all sequences in schema public from authenticated;
alter default privileges in schema public revoke all on tables from public;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on tables from authenticated;
alter default privileges in schema public revoke all on sequences from public;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke all on sequences from authenticated;

-- Explicitly revoke direct PostgREST access to encrypted secrets & token hashes from authenticated
revoke all on table public.user_secrets from public;
revoke all on table public.user_secrets from anon;
revoke all on table public.user_secrets from authenticated;
revoke all on table public.mcp_tokens from public;
revoke all on table public.mcp_tokens from anon;
revoke all on table public.mcp_tokens from authenticated;

-- Grant standard DML on RLS-protected application tables to authenticated and service_role
grant select, insert, update, delete on table
  public.spaces,
  public.space_titles,
  public.viewing_progress,
  public.entities,
  public.entity_facts,
  public.edges,
  public.timeline_beats,
  public.space_briefings,
  public.research_runs
to authenticated, service_role;

-- Grant DML on server-only vault tables exclusively to service_role (Hono backend)
grant select, insert, update, delete on table
  public.user_secrets,
  public.mcp_tokens
to service_role;

commit;
