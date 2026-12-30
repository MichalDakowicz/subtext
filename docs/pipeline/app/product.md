# Subtext

**For:** a viewer about to watch, or who just watched, a movie, TV series, or mixed franchise and wants to understand details, relationships, visual character cues, and subtext they would otherwise miss.
**Main action:** open a space, set your viewing-progress marker per title, and explore the spoiler-gated graph, cast look guide, timeline, subtext, and AI Q&A up to that exact point.
**Success:** the user prepares before a watch and debriefs after it across single titles or mixed franchises without ever seeing a fact, relationship, or AI answer from beyond their progress marker.
**Not doing:** public social feeds or ratings, watch-history scrobbling, native mobile/desktop apps, live "as you watch" sync feeds, recall quizzes, geographic world maps, video streaming, or subtitle scraping.

## Features

### F1 Auth & Private Account (v1)
**Screens:** S1, S7
**Done when:**
- A user signs in with email and password via self-hosted Supabase Auth and lands on their Spaces Library (`S2`); unauthenticated requests to protected routes redirect or return `401`.
- Public direct sign-up is disabled on Supabase Auth; registration runs exclusively through `POST /api/auth/register` checking `REGISTRATION_MODE` (`closed` | `invite` | `open`, default `invite`) and `INVITE_CODE`.
- Users can change their password in `S7` (and trigger password reset from `S1` when SMTP is configured), sign out to `S1`, or delete their account (removing all spaces, encrypted keys, and MCP tokens) with clear inline error handling on network failure.

### F2 Spaces & Multi-Title Library (v1)
**Screens:** S2, S3
**Done when:**
- A user creates a space holding one movie, one series, or multiple mixed titles (e.g., a film plus a spin-off series), renames it, deletes it with confirmation, and manages titles afterward (add title, remove title with confirmation, reorder `watch_order`, edit season/episode counts or `wikipedia_slug`).
- Adding a title supports manual entry from M1 and TMDB search once TMDB key is configured (falling back cleanly to manual entry if TMDB fails).
- Empty first run shows clear onboarding actions (create a space, load a spoiler-safe sample space, or configure keys in `S7`).

### F3 Spoiler-Safe Viewing Progress & Modes (v1)
**Screens:** S3
**Done when:**
- Every space stores one viewing-progress marker per title using exact numeric coordinates: `(0, 0)` for `not_started` (pre-watch premise only), `(1, 1)` for `watched` movies, `(season, episode)` for `in_progress` series, and `(9999, 9999)` for `watched` series, plus a global `Prepare | Debrief` mode switch. New spaces open at `not_started (0, 0)` in `Prepare` mode.
- Entity identities (`entities`) are separated from versioned episode-tagged facts (`entity_facts`), edges, beats, and briefings: advancing reveals new facts and rewinding strips later facts without hiding recurring characters or leaking twists across single titles or mixed franchises.
- Records beyond the current marker or missing a valid `(source_title_id, source_season, source_episode)` are stripped server-side before any JSON reaches the browser or any AI prompt; requesting a post-marker entity ID directly returns `404`.

### F4 Monochrome Knowledge Graph & Inspector (v1)
**Screens:** S3
**Done when:**
- The canvas renders inside the sculpted `#1B1B1E` matte perimeter frame with left-docked icon rail and bottom Ask dock, showing an open map placed by its connections: cards that belong together stand in named regions, kinds told apart by shape or icon, the lines that explain the map can be followed without hovering and the rest appears on hover or select, a focus view shows one card with everything it is linked to, a real space of about 50 cards can be read as a whole, a dot grid that moves with the map, zoom/pan/fit, and a confidence (`Confirmed` / `Interpretation`) filter. Cards already there do not move when the marker goes forward or new notes arrive; only one that stood without a link goes to its group with its first link.
- Clicking a node highlights connected edges and opens the right Knowledge Card Inspector showing the actor portrait & visible visual cues (for characters), spoiler-gated On-screen facts, Subtext interpretations, confidence badges, source + episode citations, connected entities, and `"Why does this matter?"`.
- Users can manually add, edit, or delete entities, facts, and edges (marked `is_manual = true` so AI/MCP runs never overwrite them) with inline validation.

### F5 Cast & Character Look (TMDB) (v1)
**Screens:** S4
**Done when:**
- Syncing cast via the server's TMDB proxy populates characters with their actor name, `tmdb_person_id`, monochrome-styled TMDB profile photo, and debut tag: billed movie cast and Season 1 regular TV cast default to `(0, 0)` so pre-watch `Prepare` mode shows the main cast immediately, while Season `s >= 2` regulars tag `(s, 1)` and episode-specific guests tag `(s, e)` (stripping unrevealed spoiler aliases).
- Characters who debut after the current progress marker stay hidden until the marker reaches their debut; `visual_cues` and story `department`/factions are editable manually on `S4` and enriched automatically by AI Research (`F7`) or MCP (`F8`).
- Clicking `Open in graph` focuses that character on `S3`; missing TMDB key or TMDB outage displays an actionable banner linking to `S7`, preserves cached cast cards, and displays required TMDB attribution.

### F6 Timeline & Subtext Views (v1)
**Screens:** S5, S6
**Done when:**
- `S5` displays spoiler-gated plot beats with cause-and-effect links, switches between `Episode order` and `Story chronology` (using fractional `chronology_index` so multi-title and incremental inserts slot cleanly), and shows a locked `SpoilerCurtain` for unwatched episodes.
- `S6` adapts to the active mode: `Prepare` shows spoiler-gated `Pre-watch Briefing` (`space_briefings`), `Key Terms & Glossary` (`entities` with `lane = 'glossary'`, kept off the 4-lane graph canvas), `Who to Watch For`, and `Watch Order`; `Debrief` shows easily missed details, recurring motifs, and Confirmed vs Interpretation breakdowns with citations.
- Clicking any beat or subtext item opens its evidence and jumps to the linked graph node; empty spaces prompt to run research for the active mode or add items manually.

### F7 BYOK Multi-Provider AI Research & Graph Chat (v1)
**Screens:** S3, S7
**Done when:**
- A user saves their own API key for **Anthropic (Claude)**, **OpenAI (ChatGPT)**, or **Google (Gemini)**, picks a curated or custom model ID, verifies it with `Test key`, and triggers async `Research up to here` (`202` job with live SSE/polling status) to fetch spoiler-safe TVmaze/pre-sliced Wikipedia episode summaries + TMDB cast + scoped search and upsert deduplicated entities, episode-tagged facts, visual cues, edges, beats, and briefings without overwriting manual edits.
- Submitting a question in the sculpted bottom `AskDock` (or clicking `"Why does this matter?"` in `S3`) answers strictly from spoiler-gated space context (plus optional spoiler-safe web search), cites sources, and highlights referenced nodes on `S3` (or navigates to `S3` when clicked from `S4–S6`).
- Invalid keys, provider rate limits, or schema failures surface a clear non-destructive error with retry and never corrupt existing graph records.

### F8 Streamable HTTP MCP Server (v1)
**Screens:** S7
**Done when:**
- `/mcp` implements stateless Streamable HTTP MCP authenticated with per-user Bearer Personal Access Tokens (`stx_*`) created and revoked in `S7`, working with Claude (added on web or desktop as a custom connector with a Bearer header, then usable on the phone), Claude Code, Codex CLI, Gemini CLI, and any HTTP MCP client supporting Bearer auth headers.
- Clients can list spaces, read spoiler-gated graph/progress data, and upsert entities, episode-tagged facts, edges, beats, briefings, and cast cues in small batches (`<100 KB` per call); writes tagged beyond the user's current progress are stored hidden until unlocked, and writes within current progress appear live in the open UI via the space SSE event stream.
- Revoked or invalid tokens return `401`, and malformed batch payloads return structured validation errors without partial corruption.

### F9 Settings, Keys & Source Credits (v1)
**Screens:** S7
**Done when:**
- Users can add, test, choose curated or custom model IDs for, and delete keys for Anthropic, OpenAI, Google Gemini, and TMDB; keys are encrypted at rest with AES-256-GCM and only a masked suffix (`...abcd`) is ever returned to the browser.
- Users can create (one-time secret reveal), copy CLI config snippets for, and revoke MCP Personal Access Tokens.
- Source credits visibly display TMDB attribution ("This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.") and Wikipedia CC BY-SA 4.0 / TVmaze attribution.

### F10 Production Deploy, Backups & Observability (v1)
**Screens:** none
**Done when:**
- Merging to `main` after green GitHub Actions CI (`ubuntu-latest`) builds and activates the single Docker container on the home server via compose CD, serving `https://subtext.dakowicz.xyz/version.json` with the live commit SHA and `/api/health` returning `200`.
- Dedicated self-hosted Supabase project (`subtext-api.dakowicz.xyz`) runs all SQL migrations with RLS enforced on every user table and public direct sign-ups disabled.
- Backup and restore of the Subtext Postgres database is executed and verified against a scratch restore before v1 sign-off.

### F11 Shared Spaces & Friend Invites (later)
Invite friends to view or co-edit a space while each person keeps their own spoiler-progress marker.

### F12 Character Ribbons & Perspective View (later)
Scene-by-scene character presence ribbons and single-character POV twist filters.

### F13 Exportable Episode Digests & Recall Quizzes (later)
Export Prepare/Debrief briefings to Markdown or Notion and generate pre-episode recall flashcards.

### F14 Adaptation Comparisons & Fictional Maps (later)
Side-by-side book-vs-screen tables and events pinned onto real or fictional maps.

## Flows

1. First open & onboarding: S1 (sign in or invite register) -> S2 (empty library) -> click `Configure keys` -> S7 (save TMDB + AI provider key or create MCP token) -> S2 -> click `+ New Space` -> add title(s) -> S3 (space opens at `Not started (0, 0)` in `Prepare` mode).
2. Prepare before watching: S2 -> open space -> S3 -> keep progress marker at `Not started` or last watched episode, ensure mode is `Prepare` -> review `S6` Pre-watch Briefing & Glossary and `S4` Cast portraits/visual cues -> glance at spoiler-safe `S3` Graph.
3. Debrief after watching: S3 -> advance progress marker to the episode/film just watched, switch mode to `Debrief` -> click `Research up to here` (async BYOK job) or run research via MCP -> newly unlocked facts appear live across `S3`, `S5`, and `S6` -> ask a follow-up question in `AskDock` or click `"Why does this matter?"` -> cited nodes highlight on canvas.
4. Mixed franchise & title management: S3 -> open `SpaceSwitcher` -> `Manage titles` -> attach sequel film or spin-off series, set `watch_order`, or update season counts -> set independent progress markers per title -> toggle `Episode order` vs `Story chronology` in `S5`.
5. Error / missing key recovery: S3 -> click `Research up to here` or `Ask` without an AI key -> inline notice links to `S7` or MCP setup; existing graph, Cast, Timeline, and manual editing remain fully usable.

## Agreed with the user
- 2026-12-28: Name `Subtext`; two modes (`Prepare` / `Debrief`); both BYOK API and MCP; movies, series, and mixed franchises in one space; pasted view list is inspiration, better ideas win.
- 2026-12-28: Dedicated **Cast & Actors** section powered by TMDB (user supplies API key) so characters are visually anchored by their actor's portrait and visual recognition cues.
- 2026-12-28: Private personal app with an account system (Supabase Auth) on self-hosted Supabase on the user's home server.
- 2026-12-28: BYOK for in-app AI API mode supporting major providers: **Anthropic (Claude)**, **OpenAI (ChatGPT)**, and **Google (Gemini)**, alongside MCP.
- 2026-12-28: Hosted at `subtext.dakowicz.xyz` in React + TypeScript; GitHub repo `MichalDakowicz/subtext` is **public** (private server hosts/ports and secrets never committed).
- 2026-12-28: Visual design locked on `design/monochrome-canvas.html` — monochrome matte `#1B1B1E` continuous 4-sided sculpted control frame merging into the left icon rail and bottom Ask dock with concave fillets, enclosing the recessed `#0B0B0C` dot-grid canvas, zero glassmorphism.
- 2026-12-28: **v1 plan approved** — build MCP before BYOK AI API in M3; authorized provisioning self-hosted Supabase (`subtext-api.dakowicz.xyz`), compose CD (`subtext.dakowicz.xyz`), and merging M1–M4 PRs automatically on green CI.

- 2026-12-29: additive changes to the live Subtext database may be applied without asking until v1 is done: backup right before, reviewed, with written steps back. Anything that deletes or rewrites saved data still needs a yes.
- 2026-12-29: account and library accepted as they are.
- 2026-12-29: Timeline and Subtext views, the rebuilt graph and editing by hand accepted as they are.
- 2026-12-29: canvas with four fixed columns rejected ("its hard to read, can you improve the graph placements connectors given, use the fact that the canvas is a limitless space"): the columns go, connections decide the placement (slice 2.9).
- 2026-12-29: that graph rejected on the first real, dense space ("this is not readable at all, also why is the background a solid color and not thje proper dot grid"): named regions, ranked lines, focus view, visible dot grid (slice 2.11). It is judged on that space.

## Decided by me
- React 19 + Vite 8 + TypeScript 7 strict + Hono 5 single-container Node backend in an npm monorepo + dedicated self-hosted Supabase (`subtext`): matches user defaults, avoids Edge Function timeouts during async deep research and Streamable HTTP MCP, and fits compose CD cleanly; expensive to change later.
- Split `entities` (identity + debut) from `entity_facts` (episode-tagged `on_screen`, `subtext`, `visual_cue` entries) with `dedup_key` and `is_manual`: guarantees rewind safety, multi-title shared characters, and non-destructive incremental research; expensive to change later.
- Server-side invite registration (`DISABLE_SIGNUP=true` on Supabase GoTrue + `POST /api/auth/register` checking `INVITE_CODE`): prevents strangers from bypassing invite checks directly against the public Supabase API; moderate to change.
- Server-side AES-256-GCM encryption for stored BYOK AI keys and TMDB key using `VAULT_MASTER_KEY` in `secrets.env`: keeps keys out of client bundles and git while supporting mobile/browser use anywhere; moderate to change.
- Stateless Streamable HTTP MCP with per-user Bearer PATs in v1 plus SSE `/events` for live UI updates: works with Claude web, desktop and mobile (fixed header, checked in Anthropic's docs 2026-12-29), Claude Code, Codex CLI, and Gemini CLI; moderate to change.
- Multi-provider BYOK adapter using Zod compiled to OpenAI-strict JSON Schema plus a 2-step `web search -> JSON extraction` fallback and curated + custom model IDs: handles Anthropic citation stripping and Gemini 2.5 search+schema limits cleanly; cheap to change.
- Supabase Auth's audit log in the database is off: it kept the email address of deleted accounts; cheap to change.
- Nothing that came from TMDB goes to an AI: MCP and API research do not see actors, portraits or characters that only the cast sync created. A note about the same character and the card of the sync are stored apart and shown as one, matched on every read from what is visible: so a note never gets a face too early, and hidden notes leave no trace. A card the user edits becomes their note. The name, year and episode counts of a title the user put into a space do go to the AI, also when TMDB search filled them in: without them it cannot know what to write about; cheap to change.
- A title without a TMDB number (typed by hand or made by an AI) is named in Cast and can be linked there once with `Find on TMDB`; seasons and episodes stay as entered. A wrong link means removing the title and adding it again; cheap to change.
- Interface in English: matches user's prompt language; cheap to change early.

## Later
- OAuth 2.1 browser-consent flow for `/mcp` alongside Bearer PATs: only for clients that take no header (ChatGPT, Gemini app); Claude does not need it.
- Shared spaces with per-viewer progress markers (`F11`): v1 is single-owner private accounts.
- Character ribbons, POV perspective view, Markdown/Notion digest export, and adaptation tables (`F12–F14`): build after core graph + Cast + BYOK/MCP research prove daily value.
- Offline read-only PWA cache: useful on flights, defer until online experience is solid.
