# Post Engineer

**Publish the videos and images you make to every network at once, and find out
which prompt actually gets more views.**

You make the media with your own tools and upload it once. Post Engineer
publishes it now or at the time you pick, retries failed accounts and measures
each post. Run it from the web dashboard, the API, or let your AI agent do it
through MCP. Post Engineer does not generate media.

[post-engineer.com](https://post-engineer.com) is in free beta:
the first 30 accounts get in automatically, with up to 200 posts per month.
Open source under [Apache 2.0](LICENSE).

## Automated A/B testing

Posting two videos and eyeballing the views tells you little: accounts differ in
size and one lucky post skews everything. Post Engineer does the bookkeeping:

1. You write two or more prompts.
2. Your agent rotates them on the same account. Each video records its prompt version.
3. Post Engineer collects the views by itself.
4. Each video is measured against the other videos of that account, and each
   prompt gets a verdict: not enough videos, no difference yet, indicative or
   clear. The bar rises the more prompts you compare.

Use at least 10 videos per prompt (5 gives a first reading) and swap posting
times. The test compares views, so among the self-serve networks it works on
YouTube today.

## How it compares

| | Post Engineer | Postiz | Post Bridge | Buffer | Blotato |
|---|---|---|---|---|---|
| A/B testing of prompts | Built in | Not found | Not found | Not found | Not found |
| Cheapest paid plan | Free beta | US$ 29/mo | US$ 39/mo | US$ 5/mo per channel | US$ 29/mo |
| Open source | Apache 2.0 | AGPL-3.0 | No | No | No |
| TikTok and X | No | Yes | Yes | Yes | Yes |

"Not found" means their public pricing and docs landing pages did not mention
it in December 2026. Prices and features change, so check
[Postiz](https://postiz.com/pricing),
[Post Bridge](https://www.post-bridge.com/pricing),
[Buffer](https://buffer.com/pricing) (also has a free plan) and
[Blotato](https://www.blotato.com/pricing).

## What it does

- **Personas** — one brand or character and its publishing accounts, with an optional identity card for your image prompts.
- **Persona bible** — tone, values and what to avoid, so every script sounds like the same character.
- **Video pipelines** — bot roles (ideas, script, generate, edit, schedule) with a queue per step. Your bots make the media.
- **Pipeline gates** — optional human approval: nothing publishes until you approve it on the site.
- **Metrics and experiments** — views, engagement, YouTube retention and prompt A/B tests per account.

**Pipelines** — every persona is born with a pipeline (`default`, `auto` or `review-first`). Agents work each step with `pipeline_posts_write` (`claim`, then `submit` with the claim token); `pipeline_posts (action: queue)` shows what waits.

> **Instagram, Threads and Facebook** are not self-serve: Meta has not approved this site for production yet. Ask us on [WhatsApp](https://wa.me/351962248268) and we enable it manually.
- **Scheduling & publishing** — now or later, with status and retry per account.
- **Agent control** — the MCP server gives Claude, Cursor, Codex or OpenCode the same powers as the dashboard.

## Connect your agent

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

Get your key at [post-engineer.com/recipes](https://post-engineer.com/recipes),
or connect to `https://post-engineer.com/mcp` with OAuth sign-in, no install.
Tools and other clients: [apps/mcp/README.md](apps/mcp/README.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

<sub>**Support:** [madebyryandev@gmail.com](mailto:madebyryandev@gmail.com) · [WhatsApp +351 962 248 268](https://wa.me/351962248268)<br>
**Storybook:** [main](https://ryan-carloso.github.io/post-engineer/main/) · PRs at `https://ryan-carloso.github.io/post-engineer/pr-<number>/` · locally `pnpm storybook:web`</sub>
