# Contributing to Post Engineer

Thanks for wanting to contribute! This document covers how we work. By
participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Getting started

Local development needs Node.js 22 or newer, pnpm 10, and Docker. From a
fresh checkout:

```bash
pnpm install
pnpm dev:setup
pnpm dev:web
```

`pnpm dev:setup` checks those tools, starts the local Supabase stack and a
local S3 storage (SeaweedFS), applies `supabase/migrations`, and writes `apps/web/.env` when
that file is absent. It prints a local email and password. The dashboard
listens on http://localhost:3434. An existing `apps/web/.env` is left as it
is. If that file points at a hosted Supabase, the command stops before it
migrates or seeds anything.

Then pick or open an issue describing the change. Small, focused changes are
easier to review than large ones.

Every variable, including OAuth apps and hosted services, is described in
[apps/web/ENV.md](apps/web/ENV.md).

## Branch and PR conventions

- **Never push directly to `main`.** All changes go through a pull request.
- Create a branch from `main` with a descriptive name:
  `feat/<short-description>`, `fix/<short-description>`, `docs/<short-description>`.
- Keep PRs small and focused; one logical change per PR.
- Fill in the PR template: what changed, why, how it was tested.
- A PR is merged only when CI is green, review threads are resolved, and a
  maintainer approves. The maintainers merge — please do not merge your own PR
  unless explicitly asked.

## TDD and quality gates

- **TDD by default:** every code change (feature, fix, refactor) ships with
  new or updated tests. Write the failing test first, then the code.
- Before opening a PR, run the relevant gates and keep them green:

  ```bash
  pnpm test        # web (Vitest) + MCP
  pnpm lint        # ESLint + the CI script checks
  pnpm typecheck   # TypeScript strict
  ```

- Per-app commands: `pnpm dev:web` (Next.js on :3434). See
  [apps/web/README.md](apps/web/README.md) and
  [apps/mcp/README.md](apps/mcp/README.md).

## Storybook

Run the component stories locally with `pnpm storybook:web` (port 6006).
Stories cover shared components from `apps/web/components/` only. Pages, page
sections, page frames and one-off pieces under `apps/web/app/` stay out.
A static build is published to GitHub Pages on every push to `main` and
on every pull request that touches `apps/web`:

- `main`: https://ryan-carloso.github.io/post-engineer/main/
- Pull request: `https://ryan-carloso.github.io/post-engineer/pr-<number>/`
  (the workflow also comments the link on the PR)

Previews are served from the `storybook-previews` branch. One-time setup
by a repository admin: Settings → Pages → Source: Deploy from a branch →
`storybook-previews` / (root). To backfill a preview for an older pull
request, run the `Storybook preview` workflow manually with the PR number.
Previews are built only for pull requests from a branch of this repository.

## Code conventions

- **All code comments in English.** If you touch a file that has non-English
  comments, convert them to English as part of your change.
- TypeScript: strict mode, no `any` (use `unknown` + type guards), no silent
  fallbacks for environment variables — fail explicitly when a required
  variable is missing.
- Server actions must use the `"use server"` directive; keep OAuth, fetching,
  and state management out of presentational components under
  `apps/web/components/ui/`.
- Never log or print secrets, tokens, or API keys. Never commit real
  credentials — the env file (`apps/web/.env`) is gitignored by design.

## Reporting issues

Use the issue templates (bug report / feature request) in
`.github/ISSUE_TEMPLATE/`. Include reproduction steps, expected vs. actual
behavior, and the relevant logs (redact any secrets). Security issues go
through [SECURITY.md](SECURITY.md), not public issues.
