# Post Engineer

Nx + pnpm monorepo: `apps/web` (Next.js), `apps/mcp` (MCP server), `shared/contracts`, `supabase/migrations`. Root: `pnpm test`, `pnpm lint`, `pnpm typecheck`; per app `pnpm exec nx test web|mcp`. CI checkers print what is wrong: fix the code, never weaken a gate. Every change ships with tests.

Public copy (public-copy): `shared/contracts/providers.ts` (`SOCIAL_PROVIDERS`, `META_PROVIDERS`, derived `PUBLIC_PROVIDERS`) and `shared/contracts/public-features.ts` (`PUBLIC_FEATURES`) are the one source for what the landing, READMEs and accounts page may feature. Never retype those lists in copy. Meta networks (Instagram/Threads/Facebook) are not self-serve until Meta approves production: never feature them in the landing or READMEs; the accounts page shows them only with the WhatsApp restricted-access notice. After changing a provider, a public feature, or its wording, run `node .github/scripts/public-copy/generate.mjs` and keep the landing i18n (EN/PT) in sync — `pnpm lint:public-copy` fails on drift, on a dropped feature, or on Meta featured as self-serve. Deleting or renaming a component/key the gate references must fail the gate, not silently pass.

## Issue and PR images

Never commit issue or PR images to a git branch. Attach them with `gh issue create|edit --attach <file>` or `gh pr create|edit --attach <file>` so they live as GitHub user-attachments. Images that are versioned documentation belong in `main` with the docs they illustrate. The `ui-diff-assets` branch is the one tool-owned exception for now.

## Publish-required fields fail fast

Publish-required fields (description/copy, providers, an account per provider, Pinterest board, YouTube title/tags, persona binding, media) are validated at entry, never discovered at publish time. Any new path that creates a `scheduled_posts` row or moves a slot to ready/awaiting_approval/publishing, retries, or publishes held media must call the publish-plan validation (`validatePublishPlan`/`buildProviderPlan` or a wrapper) first, or the `publish-required-fields` lint fails.

## An API key is a persona scope plus one mode

An API key acts only on the personas in `user_api_keys.persona_ids`; null reaches every persona, including the ones created later. `user_api_keys.approval_mode` alone decides whether publishing waits for a human: `yolo` publishes on its own, `approval` holds the post for the owner. There is no per-action scope list and no per-persona switch — never reintroduce one, and never derive the mode from which actions a key may take (the `publish` scope once secretly meant yolo, issue #962). The MCP surface does not change between modes. Direct-publish routes resolve each target account through `persona_default_accounts` and deny a scoped key (empty list included) when an account is bound to a persona outside its scope or bound to no persona at all; an empty persona selection in the key form never widens to null — all-personas is an explicit toggle.
## Global fail fast

Every POST/PATCH/PUT route that reads a body validates it at entry (zod schema `safeParse` or a `validate*`/`parse*` helper reachable in its import closure) or carries a typed exemption in `.github/scripts/route-validation/allowlist.json`; the `route-validation` lint fails otherwise. Required fields are never silently defaulted: new `?? ''` / `?? ""` / `?? []` or empty catch blocks fail the `no-masking` lint, whose baseline in `.github/scripts/no-masking/baseline.json` only ever goes down. The web server refuses to boot when a required env var (`apps/web/lib/server-env.ts`) is missing.

## The MCP surface tells the truth before the call

Every tool in `apps/mcp` is one intent, and its name and annotations say what the call can do before it is made: a read tool keeps the bare noun and carries `readOnlyHint: true` with `destructiveHint: false`, a write tool ends with `_write` and carries the opposite pair. `publish_video` is the one write tool named after its verb instead of the noun, and it is listed in `.github/scripts/mcp-surface/baseline.json`. A tool with a single action answers without the `action` field. No tool advertises one field under two names (`persona` and `personaId`, `accounts` and `accountIds`), every advertised field carries a description, every action's required fields appear in the tool description, and every `tool (action: x)` a description names is one the server really offers. The `mcp-surface` lint reads the `tools/list` of the built server and fails on any of these; `baseline.json` holds the byte budget per tool and in total, which only ever goes down, so raising it is a deliberate change explained in the pull request. Changing the tool surface means updating `apps/mcp/README.md`, `apps/web/components/ui/mcp-docs-section.tsx` and both `mcp-tools-i18n-*.ts`, or the docs sync test fails.

## A tool never drops a key it does not take

An MCP tool answers a key it does not take, or a field another action takes, with an error naming the tool, the action and the field — never by ignoring it: a dropped key makes a typo answer as if it worked, and the user sees a call that "succeeded" without doing anything. The handler validates the chosen action's fields with `z.object(...).strict()` while the advertised schema stays `z.looseObject`, so the call reaches the handler that can answer. The `mcp-surface` lint probes every tool with a key it does not take, and the `mcp-tool-guard` lint fails any `registerTool` anywhere in the repository that ships no annotations, whose name does not say whether it writes, or whose schema strips unknown keys instead of refusing them. `.github/scripts/mcp-tool-guard/allowlist.json` names the exemptions, each with a reason, and only ever shrinks.

## Vibe reviewer runs bounded with a no-tools system prompt

The Vibe CI reviewer gets the full diff in its prompt, so it must answer directly: `--max-turns 5`, `--thinking max` (user decision 2026-12-09; turns stay bounded, `--time-limit 600`, 3 attempts), a `--system-prompt-file` stating it has no tools, and an explicit do-not-use-tools instruction (`read_file` stays the only enabled tool). Without the system prompt the model burns its turns on denied bash calls and produces no verdict. With 30 turns and `read_file` available, DeepSeek wandered the repo and hit the 600s time-limit with no verdict (PR #978, run 48349441015); bounded, the same prompt finished in ~3 minutes; thinking max measured 47s locally on a small diff only, not full-diff validated; keep 3 attempts so one exhausted attempt does not consume the budget. A normalization test must assert the normalized form exactly (endswith / absence of the unnormalized form), never a substring the raw input already contains.

## Reviewer gates name their own key

Every step that consumes a reviewer's output gates on that reviewer's own key output (`has_mistral_key` for Vibe), never on a shared/fallback gate like `has_key` — even when the shared gate happens to be always-true today. A validator check named for a property must assert every instance of that property (all image exclusions, not just `.png`), and substring guards scope to the step block they name, never the whole workflow file.
