---
status: active
---
# Subtext

## Now
| Slice | Role | Brief | Branch or worktree | Waits for |
|---|---|---|---|---|
| 2.5 | senior `a1c55c65317216889` | briefs/2.5-senior.md | local branch `feat/2.5-cast-restored`, pushed as `origin/feat/2.5-cast` at a095fae, `.claude/worktrees/agent-a1c55c65317216889` | pictures, rebase onto e6ccd61, PR; then review (spoiler gate, MCP) |
| 3.3 | senior `afb6862eaffcbad2e` | briefs/3.3-senior.md | PR #19, head `a7736b7`, `.claude/worktrees/agent-afb6862eaffcbad2e` | built (359 tests); security review runs, findings go to the senior |

Next: merge 2.10, 2.5, 3.3 as they come; then 2.7 (M2 proof), 3.4, 3.5. The server's runbook still has to list `0004` as applied.
A crash on 2026-12-29 zeroed some files (branch ref of 2.5, three files each of 2.5 and 3.3); all repaired and checked.
Database changes: standing yes for additive ones (product.md).
Waiting for the user, only 3.2 is blocked by it: an account on the live site, the MCP connector in their Claude (3.2), the TMDB key in Settings.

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
- [ ] 2.5 (also: MCP refuses a new card whose `known_from` is later than a fact on it in the same call, `mcp/notes.ts`, otherwise its later name shows early; the sync fills in portraits again after an AI sent a hidden card anew) Cast & Character Look (`S4`): TMDB cast sync (portraits, `(0,0)` movie/S1 debut tags), manual visual-cue & department editor, department filters, and `Open in graph` jump (F5, S4; after 2.2, 2.8)
- [x] 2.6 (PR #15; proof: evidence/2.6/, 222 tests; left for 2.7: error and retry, live updates on the new views, keyboard; "Add beat" comes with 2.4) Story Timeline (`S5`) and Subtext & Briefing (`S6`) views with fractional chronology order, `SpoilerCurtain`, `Prepare` briefing/glossary vs `Debrief` motifs (F6, S5, S6; after 2.8)
- [ ] 2.7 M2 end-to-end visual and spoiler-gate advance/rewind proof across `S2–S6` on desktop and mobile (F3, F4, F5, F6; after 2.4, 2.5, 2.6)

## M3 MCP First, Then BYOK AI Research & Ask
**Proves:** First, populate and read a space live via Streamable HTTP MCP from Claude Code/Codex/Gemini CLI; then add BYOK Anthropic/OpenAI/Gemini Deep Research and Ask the Graph with cited canvas highlights and zero spoilers.
- [x] 3.1 (PR #14, merged and live with `0004`; proof: evidence/3.1/live/, two review rounds, a real MCP client and Claude Code over the public address, accounts isolated) Stateless Streamable HTTP MCP server (`/mcp`) and Personal Access Token management in `S7`: Bearer PAT auth via scoped service client, batched spoiler-gated read/write tools, and live SSE UI refresh (F8, F9, S7; after 1.5, 2.1)
- [ ] 3.2 (Claude Code part passed on 2026-12-29 with a made-up series; open: a real title, and the Claude app with the user's connector) MCP integration proof: Claude Code fills a real title's space while it is open in the browser, and the Claude app connects with the header; the gate holds (F8, F9; after 2.8, 3.1)
- [ ] 3.3 Multi-provider BYOK adapter (Anthropic, OpenAI, Google Gemini) with OpenAI-strict JSON schema compiler, 2-step search-to-extraction fallback, curated + custom model IDs, and live `Test key` (F7, F9; after 2.2)
- [ ] 3.4 Spoiler-safe external episode fetcher (TVmaze per-episode API, pre-sliced Wikipedia episode/lead-only parser, TMDB cast merger) with unit tests proving zero post-marker text leaks (F7; after 2.1, 2.2)
- [ ] 3.5 Async Deep Research worker (`202` job queue, `dedup_key` upsert preserving `is_manual`, visual-cue & briefing population, SSE progress updates) and `ResearchProgressBanner` UI (F5, F7; after 2.8, 3.3, 3.4)
- [ ] 3.6 Ask the Graph API and wired `AskDock` + `AskAnswerPopover` (`S3–S6`): spoiler-gated context Q&A, `"Why does this matter?"` trigger, source citations, and live canvas node highlighting (F7, S3; after 2.4, 2.5, 2.6, 3.3)
- [ ] 3.7 M3 BYOK integration proof: real BYOK research run and Ask the Graph citation flow on `S3–S6` (F7; after 3.2, 3.5, 3.6)

## M4 Release Hardening & Live Proof
**Proves:** First-run onboarding, real-title walkthrough, mobile polish, verified database backup/restore, and every v1 "Done when" proven live at `https://subtext.dakowicz.xyz`.
- [ ] 4.1 First-run onboarding (sample space seed in `S2`, empty states that name MCP, empty/error state polish, keyboard shortcuts) (F2, F4, F6; after 2.7, 3.7)
- [ ] 4.2 Structured server logging, React error boundaries, Postgres `pg_dump` backup & scratch-restore verification, and full v1 live acceptance proof at `https://subtext.dakowicz.xyz` (F10; after 4.1)
