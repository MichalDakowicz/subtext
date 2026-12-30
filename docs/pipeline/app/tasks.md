---
status: active
---
# Subtext

## Now
| Slice | Role | Brief | Branch or worktree | Waits for |
|---|---|---|---|---|
| 3.4 | builder `a74c6c6d8b8eba3c9` | briefs/3.4-builder.md | `feat/3.4-sources`, PR #25, head `790ef99`, `.claude/worktrees/agent-a74c6c6d8b8eba3c9` | review: not yet (different episode numbering lets a later episode through; a nested page can block the server; six small ones). Second review: four small points (slow pattern, Lost/Friends lose everything, unreadable table trusted, translated names). **Reviewed, OK to merge at `a04ddf5`**; merge as soon as a slot is free, then #27 gets main. 3.5 must not pass `publicHost` (it would send the user's address to Wikipedia) unless the user says yes |
| 2.7 | verifier | briefs/2.7-verifier.md | `main` at `d56324f`, throwaway database | proof of M2; then one builder fixes what it finds |
| 3.5 | senior `a97517e4a96a2ee38` | briefs/3.5-senior.md | PR #27, head `ddd3bb5`, `.claude/worktrees/agent-a97517e4a96a2ee38` | built, no migration. Waits for 3.4 to be merged and for a free slot: independent review (money, spoilers). New pictures for the card after 2.12 |
| 2.12 | senior | briefs/2.12-senior.md | `fix/2.12-live-graph`, own worktree | a space that fills live shows a grid without lines or regions; **live bug, first priority** |

4.2 part 1 (health, log, error pages) is merged and live (PR #23, evidence/4.2/). Backup restore and the final proof of 4.2 stay for the end.
Next: merge 3.4, then 3.5 as they come; fixes from 2.7; then 3.6. Cards out, answers open: Cast `852adba2`, graph `7d2b1c9a` (a reject goes to `revise`).
A crash on 2026-12-29 zeroed some files (branch ref of 2.5, three files each of 2.5 and 3.3); all repaired and checked.
Database changes: standing yes for additive ones (product.md).
2026-12-29: the user has an account and a token; the server `subtext` is set up in T3 Code for all agents (a fresh agent could list their one space) and in Claude Code's normal profile (connected; whether the desktop app's chats see it is not known yet). The user filled their Dune space with it on 2026-12-29 (58 cards, 84 links, 307 notes): the real title of 3.2 is done. Open for 3.2: the Claude app on the phone.
The cards for Timeline and Subtext, and editing are accepted; the graph is rejected on the real space (2.11).
Waiting for the user: the TMDB key in Settings.

## User-only steps
- Slice 1.8 (M1, ~1 min): create your account on the live site with the invite code.
- Slice 3.2 (M3, ~2 min): add the MCP connector in your own Claude account. Unblocks the proof on web and phone.
- Slice 2.5 (M2, ~1 min): enter your TMDB API key in `S7` to test real actor portraits & cast sync (unit/E2E tests mock TMDB). Unblocks live Cast verification.
- Slice 3.7 (M3, ~1 min): enter one BYOK AI key (Anthropic, OpenAI, or Google Gemini) in `S7` to verify live Deep Research & Ask (unit/E2E tests mock AI SDKs). Unblocks live BYOK verification.

## M1 Thin Live App
**Proves:** A real user registers via invite code and signs in at `https://subtext.dakowicz.xyz`, creates and manages a Space with manual titles in self-hosted Supabase, with green public CI (`ubuntu-latest`) and automated compose CD serving `/version.json`.
- [x] 1.1 Monorepo scaffold, shared Zod contracts, spoiler-gate comparator, design tokens CSS, and public CI workflow with secret scan (setup) (PR #1, merged) proof: CI #52379577556 green (8/8 tests)
- [x] 1.2 Postgres schema (`spaces`, `space_titles`, `viewing_progress`, `entities`, `entity_facts`, `edges`, `timeline_beats`, `space_briefings`, `user_secrets`, `mcp_tokens`, `research_runs`) and RLS migrations (F1, F2, F3; after 1.1) (PR #3, merged) proof: CI #52383050932 green (20/20 tests), RLS review fixed & verified
- [x] 1.3 (PR #6, merged; proof: 110 tests, built image run against a throwaway Supabase, independent review) Hono server shell (`/api/health`, `/version.json`, runtime `/api/auth/config`, invite-gated `/api/auth/register`, `DELETE /api/auth/account`, JWT middleware, scoped service-role helper, Spaces & Titles CRUD API, SPA static serving) plus Dockerfile, `compose.yml`, and `scripts/deploy.sh` (F1, F2, F10; after 1.1, 1.2)
- [x] 1.4 `SculptedFrame` SVG bezel shell (`TopBar`, `IconRail`, base `AskDock` chrome) and Sign In / Invite Sign Up / Password Recovery UI (`S1`) (F1, S1; after 1.1) (PR #2, merged) proof: CI #52381426925 green (21/21 tests), evidence/1.4-s1/
- [x] 1.5 (PR #7, merged and live; proof: evidence/1.5/) Spaces Library (`S2`: manual space & multi-title CRUD, manage titles modal) and Settings account/password/sign-out/delete base (`S7`) (F1, F2, S2, S7; after 1.3, 1.4)
- [x] 1.6 Provision self-hosted Supabase (`DISABLE_SIGNUP=true`), apply `0001`, its public route, runtime settings on the server (F1, F10; after 1.2) proof: 23 of 23 checks over the public address, sign-up refused, users isolated, in the nightly backup (restore not tried yet)
- [x] 1.7 Join the compose CD and go live at `https://subtext.dakowicz.xyz` (F10; after 1.3, 1.6) proof: live `/version.json` = main, register to account deletion over the public address, restart survived
- [x] 1.9 Security headers, own fonts (setup; after 1.3) (PR #10, merged) proof: headers on the live site, no policy errors in the browser
- [x] 1.8 Prove M1 on the live site: `S1`, `S2`, `S7` (F1, F2, F10; after 1.5, 1.7, 1.9) proof: evidence/m1/, 8 of 9 steps; the ninth is 1.10
- [x] 1.10 Fix what 1.8 found: sign-out without a network, raw error texts, build note in the Ask bar (F1; after 1.8) (PR #12, merged and live) proof: evidence/1.10/, films before and after

## M2 Spoiler-Safe Canvas, TMDB Cast & Views
**Proves:** Open a space, step the viewing-progress marker forward and backward, switch Prepare/Debrief, explore the monochrome Graph + Inspector, sync TMDB actor portraits and edit visual cues in Cast, and browse Timeline & Subtext with zero post-marker leaks on desktop and mobile.
- [x] 2.1 (PR #9, merged and live with `0003`; proof: 163 tests, 35 planted leaks caught, two reviews, live stream through the tunnel) Server-side spoiler-gate query engine (`entity_facts`, movies, `not_started`, multi-title franchises), graph/progress/briefing/beat/manual-CRUD API routes, SSE `/events` stream, and leak-proof unit tests (F3, F4, F6; after 1.3)
- [x] 2.2 (PR #11, merged and live; proof: evidence/2.2/, security review, live check; a search with a real key is not tried yet) AES-256-GCM key vault, Settings keys/credits API & UI (`S7`), TMDB proxy (`/api/tmdb/*` + title search upgrade for `S2`), and TMDB attribution (F2, F5, F9, S7; after 1.3, 1.5)
- [x] 2.3 Space Canvas components on sample data: 4-lane `GraphCanvas`, edges with pills, `InspectorDrawer`, phone list and bottom sheet (F4, S3; after 1.4) (PR #5, merged) proof: evidence/2.3/, CI green
- [x] 2.8 (PR #13, merged and live; proof: evidence/2.8/, live check: a hidden card appears and goes with the marker) Space Canvas live: `S3` on the graph API, progress stepper, `Prepare | Debrief` toggle, saved positions, SSE refresh (F3, F4, S3; after 2.1, 2.3)
- [x] 2.10 (PR #20, merged and live; proof: evidence/2.10/; the rebuilt graph went to the user on 2026-12-29, answer open) Readable in Prepare too, no "Confirmed" without a source (F4; after 2.9)
- [x] 2.9 (PR #18, merged and live; proof: evidence/2.9/, crossings 72 to 2, 270 tests) A graph that can be read: placement by connections on open space, lines and labels one can follow, readable first view (F4, S3; after 2.8; the user rejected the columns)
- [x] 2.4 (PR #17, merged and live; proof: evidence/2.4/, 227 tests; left for 2.7: several titles, a film, moving a locked first appearance) Space Canvas editing: manual entity/fact/edge CRUD modal (`is_manual`), `Manage titles` popover, `AskDock` canvas tools (F2, F4, S3; after 2.8)
- [x] 2.5 (PR #22, merged and live; proof: evidence/2.5/, 421 tests, two reviews; no sync with a real TMDB key seen yet) Cast & Character Look (`S4`): TMDB cast sync (portraits, `(0,0)` movie/S1 debut tags), manual visual-cue & department editor, department filters, and `Open in graph` jump (F5, S4; after 2.2, 2.8)
- [x] 2.6 (PR #15; proof: evidence/2.6/, 222 tests; left for 2.7: error and retry, live updates on the new views, keyboard; "Add beat" comes with 2.4) Story Timeline (`S5`) and Subtext & Briefing (`S6`) views with fractional chronology order, `SpoilerCurtain`, `Prepare` briefing/glossary vs `Debrief` motifs (F6, S5, S6; after 2.8)
- [x] 2.11 (PR #26, merged and live `d56324f`; proof: evidence/2.11/, 444 tests; 48 of 72 links drawn at rest on the user's Dune space, whole map readable at 1440x900) The graph stays readable on a real, dense space: named regions, ranked lines, focus on one card, a dot grid that can be seen and moves with the map (F4, S3; after 2.10; the user rejected the graph of 2.9 on their own Dune space)
- [ ] 2.12 A graph that fills live looks like the one after a reload (F4, F8; after 2.11; found in the pictures of 3.5)
- [ ] 2.7 (also fix: "Add character" is missing on the Cast tab once it has anyone; a series typed by hand has no year, so research cannot read it: a year field, and "Find on TMDB" fills in a missing year) M2 end-to-end visual and spoiler-gate advance/rewind proof across `S2–S6` on desktop and mobile (F3, F4, F5, F6; after 2.4, 2.5, 2.6, 2.11)

## M3 MCP First, Then BYOK AI Research & Ask
**Proves:** First, populate and read a space live via Streamable HTTP MCP from Claude Code/Codex/Gemini CLI; then add BYOK Anthropic/OpenAI/Gemini Deep Research and Ask the Graph with cited canvas highlights and zero spoilers.
- [x] 3.1 (PR #14, merged and live with `0004`; proof: evidence/3.1/live/, two review rounds, a real MCP client and Claude Code over the public address, accounts isolated) Stateless Streamable HTTP MCP server (`/mcp`) and Personal Access Token management in `S7`: Bearer PAT auth via scoped service client, batched spoiler-gated read/write tools, and live SSE UI refresh (F8, F9, S7; after 1.5, 2.1)
- [ ] 3.2 (Claude Code part passed on 2026-12-29 with a made-up series; open: a real title, and the Claude app with the user's connector) MCP integration proof: Claude Code fills a real title's space while it is open in the browser, and the Claude app connects with the header; the gate holds (F8, F9; after 2.8, 3.1)
- [x] 3.3 (PR #19; proof: evidence/3.3/, 389 tests, security review with one fix round, wrong keys refused by the three real services; no answer with a valid key seen yet, that is 3.7) Multi-provider BYOK adapter (Anthropic, OpenAI, Google Gemini) with OpenAI-strict JSON schema compiler, 2-step search-to-extraction fallback, curated + custom model IDs, and live `Test key` (F7, F9; after 2.2)
- [ ] 3.4 Spoiler-safe external episode fetcher (TVmaze per-episode API, pre-sliced Wikipedia episode/lead-only parser, TMDB cast merger) with unit tests proving zero post-marker text leaks (F7; after 2.1, 2.2)
- [ ] 3.5 (also, in `services/ai/`: plan about 50,000 output tokens for a question with search; let only `[a-z_]` codes from OpenAI into the log; take our own source marks out of texts; never repeat `answer_lost` by itself) Async Deep Research worker (`202` job queue, `dedup_key` upsert preserving `is_manual`, visual-cue & briefing population, SSE progress updates) and `ResearchProgressBanner` UI (F5, F7; after 2.8, 3.3, 3.4)
- [ ] 3.6 Ask the Graph API and wired `AskDock` + `AskAnswerPopover` (`S3–S6`): spoiler-gated context Q&A, `"Why does this matter?"` trigger, source citations, and live canvas node highlighting (F7, S3; after 2.4, 2.5, 2.6, 3.3)
- [ ] 3.7 M3 BYOK integration proof: real BYOK research run and Ask the Graph citation flow on `S3–S6` (F7; after 3.2, 3.5, 3.6)

## M4 Release Hardening & Live Proof
**Proves:** First-run onboarding, real-title walkthrough, mobile polish, verified database backup/restore, and every v1 "Done when" proven live at `https://subtext.dakowicz.xyz`.
- [ ] 4.1 First-run onboarding (sample space seed in `S2`, empty states that name MCP, empty/error state polish, keyboard shortcuts) (F2, F4, F6; after 2.7, 3.7)
- [ ] 4.2 Structured server logging, React error boundaries, Postgres `pg_dump` backup & scratch-restore verification, and full v1 live acceptance proof at `https://subtext.dakowicz.xyz` (F10; after 4.1)
