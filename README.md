# Post Engineer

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

## Support & Contact

Questions, get in touch:

- **Email:** [madebyryandev@gmail.com](mailto:madebyryandev@gmail.com)
- **WhatsApp:** [+351 962 248 268](https://wa.me/351962248268)

## Storybook

Component stories live in [`apps/web/stories/`](apps/web/stories/). Run them
locally with `pnpm storybook:web` (port 6006), or browse the published build:

- `main`: https://ryan-carloso.github.io/post-engineer/main/
- Pull request: `https://ryan-carloso.github.io/post-engineer/pr-<number>/`

## License

Licensed under the [Apache License, Version 2.0](LICENSE) — see
[CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
