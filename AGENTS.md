# Post Engineer

Nx + pnpm monorepo: `apps/web` (Next.js), `apps/mcp` (MCP server), `shared/contracts`, `supabase/migrations`. Root: `pnpm test`, `pnpm lint`, `pnpm typecheck`; per app `pnpm exec nx test web|mcp`. CI checkers print what is wrong: fix the code, never weaken a gate. Every change ships with tests.

## Issue and PR images

Never commit issue or PR images to a git branch. Attach them with `gh issue create|edit --attach <file>` or `gh pr create|edit --attach <file>` so they live as GitHub user-attachments. Images that are versioned documentation belong in `main` with the docs they illustrate. The `ui-diff-assets` branch is the one tool-owned exception for now.
