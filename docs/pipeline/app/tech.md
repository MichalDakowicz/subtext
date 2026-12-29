# Subtext — Technical Plan

## Stack
- `react@19.3.1` + `vite@8.4.6` + `typescript@7.1.2` (strict): fast typed SPA matching user defaults.
- `@xyflow/react@13.1.0`: 2D interactive graph canvas. Placement and lines are own code (`components/canvas/layout.ts`, `routing.ts`): linked cards near each other, episode by episode, so that a step forward never moves a card that is there. `d3-force` was tried and moved them.
- `hono@5.0.6` + `@hono/node-server@2.2.0` (Node 22 LTS): lightweight TypeScript HTTP server serving the built React SPA, `/api/*`, `/mcp`, `/api/health`, and `/version.json` in one Docker container.
- `@supabase/supabase-js@2.121.0` + dedicated self-hosted Supabase Postgres + Auth: user accounts, JWT auth, and row-level security.
- `zod@4.6.7`: shared runtime validation across API, MCP tool inputs, and AI structured outputs.
- `@modelcontextprotocol/server@2.6.0` (v2, stable line): stateless Streamable HTTP MCP server (`/mcp`) through `createMcpHandler`, called as `handler.fetch(c.req.raw)` after our own Bearer check; its default `legacy: 'stateless'` also serves 2025-era clients. Not `@modelcontextprotocol/hono`: it needs Hono 4.
- `@anthropic-ai/sdk@1.25.0`, `openai@7.82.1`, `@google/genai@3.12.0`: BYOK multi-provider AI adapters.
- `vitest@5.1.2` + `@playwright/test@1.66.1`: unit, API, spoiler-gate, and browser E2E checks.

## Structure
npm workspaces monorepo:
- `packages/shared/`: Zod schemas, spoiler-gate comparator (`isVisibleAtProgress`), JSON-schema compiler for AI providers, curated provider model catalogs, TypeScript types. Imports nothing from `apps/*`.
- `apps/web/`: React + Vite SPA (`src/styles/tokens.css`, `src/components/`, `src/views/`, `src/api/`). Imports only `packages/shared` and browser libraries; never imports server code or AI/TMDB SDKs.
- `apps/server/`: Hono server (`src/routes/`, `src/db/scoped-client.ts`, `src/services/spoiler-gate.ts`, `src/services/vault.ts`, `src/services/tmdb.ts`, `src/services/sources.ts`, `src/services/ai/`, `src/services/research.ts`, `src/services/events.ts`, `src/mcp/`). Imports `packages/shared`; serves `apps/web/dist` in production.
- `supabase/migrations/`: numbered SQL migrations (`0001_init.sql`, etc.) with RLS policies.
- `scripts/deploy.sh`, `Dockerfile`, `compose.yml`, `.env.example`: root deployment contract for compose CD.

## Data
All user tables include `user_id uuid not null references auth.users(id) on delete cascade` and enforce RLS (`auth.uid() = user_id`).

- **Progress coordinate rule:** `(0, 0)` = `not_started` (pre-watch premise); movie `watched` = `(1, 1)`; TV `in_progress` = `(season, episode)`; TV `watched` = `(9999, 9999)`. A fact tagged `(source_title_id, source_season, source_episode)` is visible iff `(source_season, source_episode) <= (progress.season, progress.episode)` for `source_title_id`.
- **Specials rule:** a special (season 0, episode above 0) is visible only when its series is marked `watched`, in the shared comparator and in the SQL counts; a marker cannot stand on one.
- **Grown series rule:** when a title marked `watched` gets more seasons or episodes, the same edit turns its marker into `in_progress` at the last episode known before.
- `spaces`: `id`, `user_id`, `name`, `mode` (`prepare` | `debrief`), `updated_at`, `created_at`. Deleting a space cascades to all child tables.
- `space_titles`: `id`, `space_id`, `user_id`, `tmdb_id` (nullable), `tvmaze_id` (nullable), `wikipedia_slug` (nullable), `media_type` (`movie` | `tv`), `title`, `release_year`, `watch_order` (int), `total_seasons` (int), `episode_counts` (jsonb). Deleting a title cascades its progress, facts, edges, beats, and briefings.
- `viewing_progress`: `id`, `space_id`, `title_id`, `user_id`, `status` (`not_started` | `in_progress` | `watched`), `season` (int default 0), `episode` (int default 0), `updated_at`. Unique `(space_id, title_id, user_id)`.
- `entities`: `id`, `space_id`, `user_id`, `dedup_key` (text, unique per `space_id`), `kind` (`character` | `faction` | `place` | `turning_point` | `subtext` | `motif` | `glossary`), `lane` (`characters` | `factions_places` | `turning_points` | `subtext_motifs` | `glossary`), `name`, `subtitle`, `actor_name`, `tmdb_person_id`, `actor_profile_path`, `department`, `debut_title_id`, `debut_season` (int not null), `debut_episode` (int not null), `position_x` (double precision nullable), `position_y` (double precision nullable), `is_manual` (bool default false), `created_at`, `updated_at`. Deleting an entity cascades its `entity_facts` and connected `edges`. Rule: an entity is visible once its debut OR any of its `entity_facts` is visible at the user's progress; `lane = 'glossary'` renders only on `S6`, never on `S3`'s 4 canvas lanes.
- **Unversioned text rule:** `entities.name`, `subtitle` and `department` have no episode tag, so they hold only what is known at the entity's debut ("Mrs. Selvig", not who she turns out to be). A later identity, allegiance or death is an `entity_facts` row or an edge. MCP tool descriptions, research prompts and the edit form all state this.
- **Reference rule:** `dedup_key`, `cause_beat_id`, `linked_entity_ids` and `spotlight_entity_ids` can point past the marker. The gate removes hidden IDs from them, never returns `dedup_key` or a hidden record's title to the browser, and locked counts say only how many.
- **Changing relationships:** several edges may join the same pair. The canvas shows the one with the latest visible tag; earlier ones are listed as history in the inspector.
- `entity_facts`: `id`, `entity_id`, `space_id`, `user_id`, `dedup_key` (unique per `space_id`), `layer` (`on_screen` | `subtext` | `visual_cue`), `content`, `confidence` (`confirmed` | `interpretation`), `source_title_id` (not null), `source_season` (int not null), `source_episode` (int not null), `source_timestamp`, `source_url`, `source_label`, `is_manual` (bool default false), `created_at`. Rewinding progress strips later `entity_facts` cleanly without hiding or mutating the parent entity.
- `edges`: `id`, `space_id`, `user_id`, `dedup_key` (unique per `space_id`), `from_entity_id`, `to_entity_id`, `label`, `explanation`, `confidence` (`confirmed` | `interpretation`), `source_title_id` (not null), `source_season` (int not null), `source_episode` (int not null), `source_url`, `is_manual` (bool default false). Rule: edge is visible iff its own tag AND both endpoints are visible at current progress.
- `timeline_beats`: `id`, `space_id`, `user_id`, `dedup_key` (unique per `space_id`), `title_id` (not null), `season` (int not null), `episode` (int not null), `chronology_index` (double precision, fractional indexing for clean multi-title inserts), `title`, `summary`, `subtext`, `cause_beat_id` (nullable self-ref, set null on delete), `linked_entity_ids` (uuid[]), `confidence`, `source_url`, `is_manual` (bool default false).
- `space_briefings`: `id`, `space_id`, `user_id`, `title_id` (not null), `season` (int not null), `episode` (int not null), `mode` (`prepare` | `debrief`), `summary`, `watch_order_notes`, `spotlight_entity_ids` (uuid[]), `source_url`, `is_manual` (bool default false), `updated_at`. Unique `(space_id, title_id, season, episode, mode)`.
- `user_secrets`: `id`, `user_id`, `provider` (`anthropic` | `openai` | `google` | `tmdb`), `ciphertext`, `iv`, `auth_tag`, `key_hint` (last 4 chars), `default_model`, `is_active` (bool), `updated_at`. Unique `(user_id, provider)`.
- `mcp_tokens`: `id`, `user_id`, `label`, `token_hash` (SHA-256 hex, never plaintext), `prefix`, `last_used_at`, `revoked_at`, `created_at`.
- `research_runs`: `id`, `space_id`, `user_id`, `mode` (`prepare` | `debrief`), `provider`, `model`, `target_progress` (jsonb), `covered_episodes` (jsonb), `status` (`queued` | `running` | `completed` | `failed`), `progress_step`, `summary`, `error_message`, `created_at`, `finished_at`.

## Access
- **Public unauthenticated routes (exact allowlist):** `GET /api/health`, `GET /version.json`, `GET /api/auth/config` (returns runtime `{ registrationMode, supabaseUrl, supabaseAnonKey }` from server env so the Docker build needs no build-time Supabase keys), and `POST /api/auth/register` (enforces `REGISTRATION_MODE` + constant-time `INVITE_CODE` check via service-role `auth.admin.createUser`). Direct public sign-ups are disabled on self-hosted Supabase GoTrue (`DISABLE_SIGNUP=true`) so `supabaseAnonKey` cannot bypass invite checks.
- **Authenticated Web API (`/api/*`):** all other API routes (including `DELETE /api/auth/account` via scoped service-role `auth.admin.deleteUser`) require a valid Supabase JWT (`Authorization: Bearer <jwt>`), verified server-side. Standard routes run queries through a per-request user-JWT Supabase client so Postgres RLS (`auth.uid() = user_id`) enforces ownership in depth.
- **Scoped service-role paths:** `/mcp` (authenticated by SHA-256 `stx_*` Bearer token -> `user_id`), async research workers, and account deletion (`auth.admin.deleteUser`) use `apps/server/src/db/scoped-client.ts`, which binds a verified `userId` and injects `.eq('user_id', userId)` on every read/write/delete (tested for zero cross-tenant access).
- **Spoiler gate enforcement:** enforced in `apps/server/src/services/spoiler-gate.ts` on every read route (`/graph`, `/cast`, `/timeline`, `/subtext`, `/ask`, and MCP read tools) before JSON serialization or LLM prompt assembly. MCP write tools accept facts tagged beyond current progress and store them hidden until the user's marker reaches that episode. To an AI a hidden note does not exist: `get_space` only counts hidden notes per episode, and a key of a hidden note gets the same answers as an unknown one.
- **Live updates:** `GET /api/spaces/:id/events` exposes an authenticated SSE stream emitting `{ type: 'space_updated' | 'research_progress', updatedAt, runId? }` whenever MCP writes or async research jobs commit; the client falls back to `GET /api/spaces/:id/version` polling every 5s when SSE disconnects.
- **Secrets:** `VAULT_MASTER_KEY` (32-byte hex in server `secrets.env`) encrypts/decrypts `user_secrets` exclusively inside `apps/server`; browser receives only `{ provider, configured, keyHint, defaultModel, isActive }`.

## Outside services
- **Self-hosted Supabase (dedicated `subtext` project at `subtext-api.dakowicz.xyz`):** Postgres, Auth (`DISABLE_SIGNUP=true`), RLS; zero third-party SaaS cost. If down, `/api/health` reports degraded and UI shows non-destructive retry error.
- **TMDB API (BYOK via user key):** title search, film/per-season TV cast credits, actor `profile_path` images (`https://image.tmdb.org/t/p/w185/...` with required TMDB attribution). Free personal tier (~40 req/10s). Strictly display/metadata only (never AI training). If down or unconfigured, cached cast stays visible and manual entry works.
- **TVmaze & Wikipedia REST API:** CC BY-SA 4.0 / CC0 episode lists and summaries. TVmaze fetches per-episode records directly; Wikipedia season/episode pages are parsed and truncated server-side at the user's progress marker **before** any text reaches an LLM; for `not_started (0, 0)` movies or series, the parser keeps **only** the lead/premise section and strips `== Plot ==` and all episode sections. Never ingest show-level all-season bios. Polite `User-Agent` and response caching; falls back to scoped search or manual entry on outage.
- **BYOK AI Providers (`Anthropic`, `OpenAI`, `Google Gemini`):** billed to the user's own API key. Curated defaults, checked 2026-12-29 (recommended first): `Anthropic`: `claude-sonnet-5-6`, `claude-haiku-5-5`; `OpenAI`: `gpt-6.1-terra`, `gpt-6-luna`; `Google`: `gemini-helium`, `gemini-3.5-flash-lite`; plus custom model ID input in `S7`. Known limits: Anthropic drops citations when web search and JSON output are combined; Gemini's combination is preview and does not list Flash-Lite, so Google always uses the 2-step path. Adapter compiles Zod schemas to OpenAI-strict JSON Schema (`additionalProperties: false`, nullable optionals, explicit `sources` arrays) and uses a 2-step `web search -> JSON extraction` fallback where native search citations and strict JSON schema conflict. Research runs asynchronously (`POST /api/spaces/:id/research` returns `202`), skipping already-researched episodes unless force-refreshed, and preserving `is_manual = true` rows.

## Running
- **Local dev:** `npm run dev` starts Vite (`apps/web`, port `5173`, proxying `/api` and `/mcp`) and Hono (`apps/server`, port `8080`) against local or dev Supabase.
- **Env names (`.env.example` only; never commit `.env` or `secrets.env`):**
  - Optional local dev only: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (production loads these at runtime from `GET /api/auth/config`, so Docker builds need zero `VITE_*` secrets).
  - Server-only runtime vars in `secrets.env` (>= 4 chars): `APP_HOST_PORT`, `SUPABASE_URL`, `SUPABASE_PUBLIC_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `VAULT_MASTER_KEY`, `REGISTRATION_MODE`, `INVITE_CODE`, `PUBLIC_HOST` (host name of the site; `/mcp` refuses any other name but localhost).
- **Production deploy (`subtext.dakowicz.xyz`):** single-container Docker Compose app deployed automatically by the home server's compose CD on green `main` CI. `Dockerfile` carries `LABEL cd.image=subtext` in every stage, no `ADD`, runs non-root, and serves `/version.json` (`{"commit":"<40 hex>"}`). `compose.yml` declares `name: subtext`, `image: ${DEPLOY_IMAGE:?}`, `pull_policy: never`, `restart: unless-stopped`, `network_mode: bridge`, `ports: ["127.0.0.1:${APP_HOST_PORT:?}:8080"]`, and `env_file: [{path: secrets.env, format: raw}]`. `scripts/deploy.sh` implements `activate` and `undo` with `flock` locking and `$DEPLOY_URL/version.json` verification.
- **Rollback & backups:** rollback via compose CD rollback command (schema migrations are additive/backward-compatible). Daily `pg_dump` backup of the dedicated `subtext` Supabase Postgres database verified by a scratch restore in M4.

## Updates
web only

## Checks
- **CI (`.github/workflows/ci.yml`):** runs on `ubuntu-latest` (public repo — never `self-hosted`), includes the secret-scan step right after checkout, plus the `tested` PR-tree skip gate on `main`.
- **Commands:**
  - `npm run lint` (ESLint across workspaces)
  - `npm run typecheck` (`tsc --noEmit` strict across all workspaces)
  - `npm test` (Vitest: spoiler-gate rewind/movie/multi-title invariants, scoped service-client tenant isolation, AES-256-GCM vault round-trip, TVmaze/Wikipedia pre-slice spoiler tests, BYOK schema compiler & mock adapters, MCP batch validation & auth, Hono API integration)
  - `npm run build` (shared + server + web production bundles)
  - `npm run test:e2e` (Playwright against built app with mocked external providers):
    1. Invite-gated Auth & Space/Title CRUD (`S1 -> S2 -> S3`)
    2. Spoiler-gate advance & rewind across Graph, Cast, Timeline, and Subtext (`S3 -> S4 -> S5 -> S6`) verifying zero post-marker leaks on desktop & mobile
    3. Settings BYOK/TMDB key save + Ask the Graph citation highlight (`S7 -> S3`)
