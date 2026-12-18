# Post Engineer

[![CI](https://github.com/Ryan-Carloso/post-engineer/actions/workflows/ci.yml/badge.svg)](https://github.com/Ryan-Carloso/post-engineer/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/post-engineer-mcp.svg)](https://www.npmjs.com/package/post-engineer-mcp)

[🇧🇷🇵🇹 Leia em Português](README.pt-BR.md)

Schedule and auto-publish the videos and images you make, to every network at
once.

Make the media with your own tools, upload it once, and Post Engineer
publishes it to your social accounts now or at the time you pick, retries a
failed account, and measures how each post performs. Personas group the
publishing accounts of one brand or character. Manage everything from the web
dashboard, drive it programmatically through the API, or let your AI agent run
it through the MCP server — all from this one monorepo. Post Engineer does not
generate media.

Post Engineer is open source under the [Apache License, Version 2.0](LICENSE).
It runs hosted at [post-engineer.com](https://post-engineer.com) in a free
beta: the first 30 accounts get in automatically, with up to 200 posts per
month.

> Prefer the hosted version? The same platform runs at
> [post-engineer.com](https://post-engineer.com) — you can skip the local
> setup and connect the MCP server straight to your account (see
> [MCP server](#mcp-server)).

## What it does

- **Personas** — group the publishing accounts of one brand or character, with an optional identity card that renders image prompts for your own image tool.
- **Persona bible** — who the persona is (summary, tone, values, catchphrases, what to avoid, content pillars), editable in the dashboard and by agents through the MCP `persona_bible` tool, so every script sounds like the same character.
- **Video pipelines** — a per-persona graph of bot roles (ideas, script, generate, edit, schedule) with a per-node queue, a human approval gate with reject-and-comment when the template has one, and a loop cap. Post Engineer orchestrates the stages; the bots make the media.
- **Pipeline gates** — a human approval step before scheduling holds publishing until the owner decides on the site; there is no approval mode on the API key.
- **Metrics and experiments** — per-post views and engagement, YouTube retention, and prompt comparisons per account.

**Pipelines** — every persona is born with a pipeline: pick a ready template (`default`, `auto` or `review-first`), one bot role per step with its own queue (ideator, generator, editor, publisher), and connect an agent to a step with the setup recipe from `/recipes`. A human gate, when the template has one, holds publishing before scheduling until the owner approves on the site; edit the graph any time in the persona kit.

Work a step with `pipeline_posts_write` (`claim`, then `submit` with the claim token); items reach the start step with `pipeline_posts_write (action: enqueue)`, and `pipeline_posts (action: queue)` shows what waits without claiming it.

> **Instagram, Threads and Facebook:** Meta has not approved this site for production yet, so these are not self-serve. To get access, talk to us on [WhatsApp](https://wa.me/351962248268) and we enable it manually. They still appear on the connected-accounts page, marked with this restriction.
- **Scheduling & publishing** — queue posts on every connected network
  (channels and groups where the network has them); track upcoming and past
  posts with per-account status.
- **Dashboard** — personas, posts calendar and history, connected social
  accounts, metrics and API keys in one Next.js app.
- **Agent control** — an MCP server ([`apps/mcp/`](apps/mcp/)) exposes the same
  capabilities to AI agents (Claude, Cursor, Codex, OpenCode): upload and
  publish media, schedule posts, manage personas and read metrics.

## Repository layout

This is a pnpm/Nx monorepo — the web app and the MCP server live together:

```text
apps/web/       Next.js 15 dashboard, API routes and the publish scheduler (TypeScript)
apps/mcp/       MCP server for AI agents (npm package: post-engineer-mcp)
```

The web app owns authentication, personas, scheduling, uploads, OAuth, the
beta access gate, the API and publishing: an in-process scheduler claims each due
slot in Postgres and publishes it through the same upload core the API uses.
The MCP server talks to the web API with a user API key. Postgres (via
Supabase) is the system of record: personas, schedules, uploads, OAuth tokens
(encrypted at rest) and API keys.

## Prerequisites

- **Node.js** 20+ and **pnpm** 10 (`npm install -g pnpm` or via corepack)
- **Docker** (local development)

## Local development

```bash
git clone https://github.com/Ryan-Carloso/post-engineer.git
cd post-engineer
pnpm install && pnpm dev:setup && pnpm dev:web
```

That is the whole local setup: Node 22+, pnpm 10, and Docker. `pnpm dev:setup`
starts a local Supabase and S3 storage (SeaweedFS), writes `apps/web/.env`, and creates a test
user. The dashboard is at http://localhost:3434.

## Checks

```bash
pnpm test
pnpm lint
pnpm typecheck
pnpm build
pnpm graph
```

Per-app details: [apps/web/README.md](apps/web/README.md),
[apps/mcp/README.md](apps/mcp/README.md).

## Storybook

Component stories live in [`apps/web/stories/`](apps/web/stories/). Run them
locally with `pnpm storybook:web` (port 6006), or browse the published build:

- `main`: https://ryan-carloso.github.io/post-engineer/main/
- Pull request: `https://ryan-carloso.github.io/post-engineer/pr-<number>/`

## MCP server

The MCP server ([`apps/mcp/`](apps/mcp/), npm package
[`post-engineer-mcp`](https://www.npmjs.com/package/post-engineer-mcp)) lets AI
agents upload and publish media, schedule posts, manage personas and read
metrics on your account. You don't need to clone this repo to use it against the
hosted platform:

```json
{
  "mcpServers": {
    "post-engineer": {
      "command": "npx",
      "args": ["-y", "post-engineer-mcp@latest"],
      "env": {
        "POST_ENGINEER_API_KEY": "<MY_API_KEY>"
      }
    }
  }
}
```

That is the Claude Desktop, Claude Code (`.mcp.json`) and Cursor shape;
OpenCode uses `mcp` with a `command` array and `environment` (see
[apps/mcp/README.md](apps/mcp/README.md#opencode)). Agents that support remote
MCP servers can connect to `https://post-engineer.com/mcp` with OAuth sign-in
instead, no install needed; that sign-in reaches every persona of the account,
including personas created later. To limit an agent to some personas, use an
API key that selects them.

Generate `<MY_API_KEY>` at
[post-engineer.com/recipes](https://post-engineer.com/recipes). The
`@latest` tag matters: `npx` reuses its cached copy without checking for
updates. To point the
server at a different deployment instead, set
`POST_ENGINEER_API_URL` (see [apps/mcp/README.md](apps/mcp/README.md) for the
full tool list, OpenCode timeout tips, and local development).

## External services you must key yourself

| Service | Required? | What for | Where to get it |
|---|---|---|---|
| Supabase | **Yes** | Postgres, auth, storage | [supabase.com](https://supabase.com) or self-hosted |
| Google OAuth app | For YouTube publishing | OAuth client id/secret | Google Cloud Console |
| Instagram (Meta) app | For Instagram publishing | OAuth client id/secret | developers.facebook.com |
| LinkedIn app | For LinkedIn publishing | OAuth client id/secret | developer.linkedin.com |
| `TOKEN_ENCRYPTION_KEY` | **Yes** | Encrypts OAuth tokens at rest | Generate yourself (`openssl rand -base64 32`) |
| `MCP_OAUTH_PRIVATE_KEY_PEM` | For MCP server OAuth | Signs MCP tokens | Generate yourself (P-256 PKCS8) |
| PostHog | Optional | Error tracking + product analytics | `NEXT_PUBLIC_POSTHOG_KEY` (browser), `POSTHOG_API_KEY` (server), `NEXT_PUBLIC_POSTHOG_HOST` — see `apps/web/.env.example` |
| Discord webhook | Optional | Publish scheduler notifications | Discord channel settings |
| `ZAI_API_KEY` | CI only | AI code-review workflow | Not a runtime dependency |

## Support & Contact

Questions, get in touch:

- **Email:** [madebyryandev@gmail.com](mailto:madebyryandev@gmail.com)
- **WhatsApp:** [+351 962 248 268](https://wa.me/351962248268)

## License

Licensed under the [Apache License, Version 2.0](LICENSE) — see
[CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
