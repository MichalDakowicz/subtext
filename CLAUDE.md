# Subtext

Web app that explains films, series and franchises as a graph, and never shows anything past the point the user has watched.
npm workspaces: `apps/web` (React), `apps/server` (Hono, also serves the built web app), `packages/shared` (Zod contracts, spoiler gate).
Data and accounts are in a self-hosted Supabase, schema in `supabase/migrations/`.

**The plan is in `docs/pipeline/app/`** (`product.md`, `tech.md`, `screens.md`, `design.md`, `tasks.md`). Read what you touch first. When a request
changes the product, change the plan first.

**This repo is public.** No secrets, server addresses, ports or user names, also not in docs, tests, commits or PRs. Names of settings go
into `.env.example`, values never.

## Checks

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

CI (`.github/workflows/ci.yml`) runs the same on every PR and is the only gate.

## Going live

- **A merge deploys by itself:** the server takes the newest green `main`, checks it, and puts the version before back when the check fails.
  Never deploy by hand. `/version.json` on the live site names its commit.
- **A new migration stops the deploy, and every one after it,** until it was applied and marked by the server's runbook (private). That needs the
  owner's yes. Say in the PR that it has one.
- A migration only adds: the old version runs on the new database until the deploy. Its way back is written in its head. An applied
  one is never changed, the next one gets a new number.
- A new name in `.env.example` that is not commented out also stops the deploy until the server has a value for it (4 characters or more).
- `Dockerfile`, `compose.yml` and `scripts/deploy.sh` are the contract with the server. The port stays bound to `127.0.0.1`: the limit
  on registrations trusts a header that only the proxy in front may set.
