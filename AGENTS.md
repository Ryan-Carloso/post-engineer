# Post Engineer

Nx + pnpm monorepo: `apps/web` (Next.js), `apps/mcp` (MCP server), `shared/contracts`, `supabase/migrations`. Root: `pnpm test`, `pnpm lint`, `pnpm typecheck`; per app `pnpm exec nx test web|mcp`. CI checkers print what is wrong: fix the code, never weaken a gate. Every change ships with tests.
