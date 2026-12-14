# Post Engineer

Nx + pnpm monorepo: `apps/web` (Next.js), `apps/mcp` (MCP server), `shared/contracts`, `supabase/migrations`. Root: `pnpm test`, `pnpm lint`, `pnpm typecheck`; per app `pnpm exec nx test web|mcp`. CI checkers print what is wrong: fix the code, never weaken a gate. Every change ships with tests.

Public copy (public-copy): `shared/contracts/providers.ts` (`SOCIAL_PROVIDERS`, `META_PROVIDERS`, derived `PUBLIC_PROVIDERS`) and `shared/contracts/public-features.ts` (`PUBLIC_FEATURES`) are the one source for what the landing, READMEs and accounts page may feature. Never retype those lists in copy. Meta networks (Instagram/Threads/Facebook) are not self-serve until Meta approves production: never feature them in the landing or READMEs; the accounts page shows them only with the WhatsApp restricted-access notice. After changing a provider, a public feature, or its wording, run `node .github/scripts/public-copy/generate.mjs` and keep the landing i18n (EN/PT) in sync — `pnpm lint:public-copy` fails on drift, on a dropped feature, or on Meta featured as self-serve. Deleting or renaming a component/key the gate references must fail the gate, not silently pass.

## Issue and PR images

Never commit issue or PR images to a git branch. Attach them with `gh issue create|edit --attach <file>` or `gh pr create|edit --attach <file>` so they live as GitHub user-attachments. Images that are versioned documentation belong in `main` with the docs they illustrate. The `ui-diff-assets` branch is the one tool-owned exception for now.

## Publish-required fields fail fast

Publish-required fields (description/copy, providers, an account per provider, Pinterest board, YouTube title/tags, persona binding, media) are validated at entry, never discovered at publish time. Any new path that creates a `scheduled_posts` row or moves a slot to ready/awaiting_approval/publishing, retries, or publishes held media must call the publish-plan validation (`validatePublishPlan`/`buildProviderPlan` or a wrapper) first, or the `publish-required-fields` lint fails.

## An API key is one persona scope

An API key acts only on the personas in `user_api_keys.persona_ids`; null reaches every persona, including the ones created later. The key carries no mode and no per-action scope list: `user_api_keys.approval_mode` is gone (issue #997) and the old `publish` scope secretly meaning yolo (issue #962) must never come back as a column, a form switch or a second permission axis. Whether publishing waits for a human comes only from the persona's pipeline: a `human_approval` node that reaches `schedule` holds publishing and the owner decides on the site (`PIPELINE_GATE_OWNER_ONLY`); a persona with no saved graph publishes freely. The MCP surface is the same for every key. Direct-publish routes resolve each target account through `persona_default_accounts` and deny a scoped key (empty list included) when an account is bound to a persona outside its scope or bound to no persona at all; an empty persona selection in the key form never widens to null — all-personas is an explicit toggle.
## Global fail fast

Every POST/PATCH/PUT route that reads a body validates it at entry (zod schema `safeParse` or a `validate*`/`parse*` helper reachable in its import closure) or carries a typed exemption in `.github/scripts/route-validation/allowlist.json`; the `route-validation` lint fails otherwise. Required fields are never silently defaulted: new `?? ''` / `?? ""` / `?? []` or empty catch blocks fail the `no-masking` lint, whose baseline in `.github/scripts/no-masking/baseline.json` only ever goes down. The web server refuses to boot when a required env var (`apps/web/lib/server-env.ts`) is missing.

## OpenCode Go is the primary reviewer, free race is the fallback

The CI reviewer is OpenCode only (user decision 2026-12-14: Mistral/Vibe removed, Modal reviewer removed with it — Modal served only the reviewer and its workspace is disabled). Primary: `opencode-go/deepseek-v4.1-flash` with thinking HIGH (`reasoningEffort: "high"` in the model options; user decision 2026-12-14, never lower it without the user saying so) via the `OPENCODE_GO_API_KEY` repo secret (OpenCode Go subscription key from the Zen console), endpoint `https://opencode.ai/zen/go/v1`, run through the same bounded race script with the primary head start (480s alone, 20m cap; reserves 12m) so a reserve never beats the primary. Missing Go key (including fork PRs, which get no secrets) logs the secret name and falls back to the free race — never claim a Go review that did not run, never `pull_request_target` to smuggle secrets. A normalization test must assert the normalized form exactly (endswith / absence of the unnormalized form), never a substring the raw input already contains.

## Reviewer gates name their own key

Every step that consumes a reviewer's output gates on that reviewer's own key output (`has_opencode_go_key` for the OpenCode Go primary), never on a shared/fallback gate like `has_key` — even when the shared gate happens to be always-true today. A validator check named for a property must assert every instance of that property (all image exclusions, not just `.png`), and substring guards scope to the step block they name, never the whole workflow file.

## Owner mail and the 24h retry marker

A server misconfiguration (`TOKEN_ENCRYPTION_KEY` missing or malformed) never emails the owner: `classifyAccountBreak` returns null for it and the connect-failed fallback must early-return on `isServerMisconfig` instead of turning that null into a generic connect email — other unclassified connect failures still email. The one-shot 24h day-retry marker (`dayRetryUsed`) must survive outcome replacement: `carryParkedState` copies it onto the fresh outcome, or an interrupted retry round persists outcomes without the marker and a resume schedules a second 24h retry.

A new `classifyAccountBreak` class is not wired until every consumer knows it: `CREDENTIAL_FAILURE_REASONS` in `account-profile-sync.ts` (held/broken account status) and the `needs_reconnect` mark in `reportAccountUnauthorized` — `insufficient_scopes` marks reconnect (accepting permissions fixes it), `account_suspended` mails without marking (reconnect cannot lift a suspension). Every connect-callback failure branch that knows the owner (token exchange and account save included, not only profile fetch) calls `reportProfileFetchFailed(provider, 'connect', error, userId)`, or the connect-failed owner mail never sends. Permanent owner-mail dedup keys are per publishing cycle: `retry_failed_slot` deletes the slot's `publish:`/`publish-retry:`/`publish-partial:` claims when a manual retry reopens it, because the attempt counter resets and would otherwise re-claim the same key forever.
