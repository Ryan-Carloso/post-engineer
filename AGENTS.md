# Post Engineer

Nx + pnpm monorepo:
- `apps/web`: Next.js
- `apps/mcp`: MCP server
- `shared/contracts`: shared contracts
- `supabase/migrations`: database

Commands: `pnpm test`, `pnpm lint`, `pnpm typecheck`.
Tests: `pnpm exec nx test web|mcp`.

## Core rules

- Every change requires appropriate tests. Never weaken CI gates to make checks pass.
- `shared/contracts/providers.ts` and `public-features.ts` are the single source of truth for public features. Never duplicate their lists.
- Meta networks are not self-serve until production approval. Never advertise them as such.
- Changes to public features require regenerating copy and keeping EN/PT translations synchronized.
- Validate all publish-required fields before scheduling, retrying or publishing. Reuse `validatePublishPlan` / `buildProviderPlan`.
- API keys are scoped exclusively through `user_api_keys.persona_ids`. `null` means all personas; empty means none. Never reintroduce approval modes or action scopes.
- Publishing approval belongs exclusively to the persona pipeline.
- Every POST/PATCH/PUT route reading a body must validate it at entry. Never silently default required fields or swallow errors.
- MCP tools must accurately describe read/write behavior, validate inputs and reject unknown fields. Never silently ignore supplied keys.
- Keep MCP documentation synchronized when changing its public surface.
- Required environment variables must be validated before server startup.

## Engineering principles

- **Fail fast:** Validate inputs, permissions, configuration and required data at system boundaries. Reject invalid states immediately with actionable errors. Avoid silent fallbacks.
- **Optimistic UI:** Prefer optimistic updates when outcomes are predictable. Update immediately, reconcile with the server and rollback on failure. Keep caches consistent.
- **Type safety:** Use strict TypeScript. Never use `any`, unsafe casts or TypeScript suppression directives to bypass errors.
- **Single source of truth:** Avoid duplicated business logic, state and configuration. Reuse shared contracts and existing abstractions.
- **Small changes:** Prefer simple, focused changes. Avoid unnecessary refactoring, abstractions and overengineering.
- **Error handling:** Show actionable, localized errors. Log technical details safely without exposing secrets.
- **Performance:** Avoid unnecessary re-renders, network requests and database queries. Paginate potentially large datasets.
- **Understand before changing:** Trace entry points, callers, contracts and downstream effects before modifying existing flows. Test the complete affected behavior.

## GitHub attachments

Never commit issue/PR images. Use `gh issue` / `gh pr --attach`. Documentation images belong in `main`. `ui-diff-assets` is the only exception.
