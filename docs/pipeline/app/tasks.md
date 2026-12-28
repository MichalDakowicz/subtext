---
status: active
---
# Subtext

## Now
| Slice | Role | Brief | Branch or worktree | Waits for |
|---|---|---|---|---|
| 1.1 | builder | `docs/pipeline/app/briefs/1.1-builder.md` | `feat/1.1-scaffold-contracts-ci` | build & check |

Next: verify 1.1, open PR, merge on green CI, then launch 1.2 + 1.4 in parallel.
Waiting for the user: none yet (slice 1.6 will need DNS/initial-account check if dashboard entry is needed).

## User-only steps
- Slice 1.6 (M1, ~2 min): confirm DNS / Cloudflare Tunnel hostname routing for `subtext.dakowicz.xyz` & `subtext-api.dakowicz.xyz` if dashboard DNS entries are needed, and choose your initial account email/password. Unblocks live M1 verification.
- Slice 2.5 (M2, ~1 min): enter your TMDB API key in `S7` to test real actor portraits & cast sync (unit/E2E tests mock TMDB). Unblocks live Cast verification.
- Slice 3.7 (M3, ~1 min): enter one BYOK AI key (Anthropic, OpenAI, or Google Gemini) in `S7` to verify live Deep Research & Ask (unit/E2E tests mock AI SDKs). Unblocks live BYOK verification.

## M1 Thin Live App
**Proves:** A real user registers via invite code and signs in at `https://subtext.dakowicz.xyz`, creates and manages a Space with manual titles in self-hosted Supabase, with green public CI (`ubuntu-latest`) and automated compose CD serving `/version.json`.
- [ ] 1.1 Monorepo scaffold, shared Zod contracts, spoiler-gate comparator, design tokens CSS, and public CI workflow with secret scan (setup)
- [ ] 1.2 Postgres schema (`spaces`, `space_titles`, `viewing_progress`, `entities`, `entity_facts`, `edges`, `timeline_beats`, `space_briefings`, `user_secrets`, `mcp_tokens`, `research_runs`) and RLS migrations (F1, F2, F3; after 1.1)
- [ ] 1.3 Hono server shell (`/api/health`, `/version.json`, runtime `/api/auth/config`, invite-gated `/api/auth/register`, `DELETE /api/auth/account`, JWT middleware, scoped service-role helper, Spaces & Titles CRUD API, SPA static serving) plus Dockerfile, `compose.yml`, and `scripts/deploy.sh` (F1, F2, F10; after 1.1, 1.2)
- [ ] 1.4 `SculptedFrame` SVG bezel shell (`TopBar`, `IconRail`, base `AskDock` chrome) and Sign In / Invite Sign Up / Password Recovery UI (`S1`) (F1, S1; after 1.1)
- [ ] 1.5 Spaces Library (`S2`: manual space & multi-title CRUD, manage titles modal) and Settings account/password/sign-out/delete base (`S7`) (F1, F2, S2, S7; after 1.3, 1.4)
- [ ] 1.6 Provision self-hosted Supabase (`DISABLE_SIGNUP=true`) and compose CD on home server, wire `S1`/`S2`/`S7` live, and prove M1 at `https://subtext.dakowicz.xyz` (F1, F2, F10; after 1.5)

## M2 Spoiler-Safe Canvas, TMDB Cast & Views
**Proves:** Open a space, step the viewing-progress marker forward and backward, switch Prepare/Debrief, explore the monochrome Graph + Inspector, sync TMDB actor portraits and edit visual cues in Cast, and browse Timeline & Subtext with zero post-marker leaks on desktop and mobile.
- [ ] 2.1 Server-side spoiler-gate query engine (`entity_facts`, movies, `not_started`, multi-title franchises), graph/progress/briefing/beat/manual-CRUD API routes, SSE `/events` stream, and leak-proof unit tests (F3, F4, F6; after 1.3)
- [ ] 2.2 AES-256-GCM key vault, Settings keys/credits API & UI (`S7`), TMDB proxy (`/api/tmdb/*` + title search upgrade for `S2`), and TMDB attribution (F2, F5, F9, S7; after 1.3, 1.5)
- [ ] 2.3 Space Canvas (`S3` read/interact): `@xyflow/react` 4-lane layout with `d3-force` vertical spacing, curved dashed edges with pills, progress stepper, `Prepare | Debrief` toggle, and right `InspectorDrawer` (F3, F4, S3; after 1.4, 2.1)
- [ ] 2.4 Space Canvas (`S3` edit & mobile): manual entity/fact/edge CRUD modal (`is_manual`), `Manage titles` popover, `AskDock` canvas tools, and mobile lane-filter + bottom-sheet inspector (F2, F4, S3; after 2.3)
- [ ] 2.5 Cast & Character Look (`S4`): TMDB cast sync (portraits, `(0,0)` movie/S1 debut tags), manual visual-cue & department editor, department filters, and `Open in graph` jump (F5, S4; after 2.2, 2.3)
- [ ] 2.6 Story Timeline (`S5`) and Subtext & Briefing (`S6`) views with fractional chronology order, `SpoilerCurtain`, `Prepare` briefing/glossary vs `Debrief` motifs (F6, S5, S6; after 2.3)
- [ ] 2.7 M2 end-to-end visual and spoiler-gate advance/rewind proof across `S2–S6` on desktop and mobile (F3, F4, F5, F6; after 2.4, 2.5, 2.6)

## M3 MCP First, Then BYOK AI Research & Ask
**Proves:** First, populate and read a space live via Streamable HTTP MCP from Claude Code/Codex/Gemini CLI; then add BYOK Anthropic/OpenAI/Gemini Deep Research and Ask the Graph with cited canvas highlights and zero spoilers.
- [ ] 3.1 Stateless Streamable HTTP MCP server (`/mcp`) and Personal Access Token management in `S7`: Bearer PAT auth via scoped service client, batched spoiler-gated read/write tools, and live SSE UI refresh (F8, F9, S7; after 2.1, 2.2)
- [ ] 3.2 MCP integration proof: real MCP client read/write round-trip updating the open space UI live and respecting the spoiler gate (F8, F9; after 2.3, 3.1)
- [ ] 3.3 Multi-provider BYOK adapter (Anthropic, OpenAI, Google Gemini) with OpenAI-strict JSON schema compiler, 2-step search-to-extraction fallback, curated + custom model IDs, and live `Test key` (F7, F9; after 2.2)
- [ ] 3.4 Spoiler-safe external episode fetcher (TVmaze per-episode API, pre-sliced Wikipedia episode/lead-only parser, TMDB cast merger) with unit tests proving zero post-marker text leaks (F7; after 2.1, 2.2)
- [ ] 3.5 Async Deep Research worker (`202` job queue, `dedup_key` upsert preserving `is_manual`, visual-cue & briefing population, SSE progress updates) and `ResearchProgressBanner` UI (F5, F7; after 2.3, 3.3, 3.4)
- [ ] 3.6 Ask the Graph API and wired `AskDock` + `AskAnswerPopover` (`S3–S6`): spoiler-gated context Q&A, `"Why does this matter?"` trigger, source citations, and live canvas node highlighting (F7, S3; after 2.4, 2.5, 2.6, 3.3)
- [ ] 3.7 M3 BYOK integration proof: real BYOK research run and Ask the Graph citation flow on `S3–S6` (F7; after 3.2, 3.5, 3.6)

## M4 Release Hardening & Live Proof
**Proves:** First-run onboarding, real-title walkthrough, mobile polish, verified database backup/restore, and every v1 "Done when" proven live at `https://subtext.dakowicz.xyz`.
- [ ] 4.1 First-run onboarding (sample space seed in `S2`, empty/error state polish, keyboard shortcuts) (F2, F4, F6; after 2.7, 3.7)
- [ ] 4.2 Structured server logging, React error boundaries, Postgres `pg_dump` backup & scratch-restore verification, and full v1 live acceptance proof at `https://subtext.dakowicz.xyz` (F10; after 4.1)
