# Post Engineer MCP Server

Public MCP (Model Context Protocol) server for [Post Engineer](https://post-engineer.com/). It lets AI agents (Claude, Cursor, Codex, and OpenCode) upload media you made elsewhere, publish it now or schedule it, measure the posts and compare prompts on your Post Engineer account. Post Engineer does not generate video.

Post Engineer is open source under the Apache License, Version 2.0 (see
[LICENSE](../../LICENSE) in the repo root).

## What is https://post-engineer.com/?

[https://post-engineer.com/](https://post-engineer.com/) is the Post Engineer web platform. You use it to:

- Create an account and log in.
- Group publishing accounts into personas (a name, an optional photo and an identity card).
- Connect YouTube / Instagram / LinkedIn / Threads / Facebook Pages / Bluesky / 3Speak / Fanvue / Pinterest / Telegram / Tumblr / Ghost / WordPress / Blogger / Mastodon / Dev.to / Hashnode accounts. Tumblr connects one blog per account: after authorizing, choose the blog on the blog-selection screen. Blogger needs the blog picked in the web app popup after Google sign-in (one connected account per blog). Ghost connects with its Admin API URL and key in the web app. Dev.to connects with a personal API key in the web app (Dev.to Settings → Extensions). Hashnode requires both a Personal Access Token and a publication choice in the web app: paste the token there, then pick a publication (the publication needs an active Hashnode Pro plan); without a publication the account is not connected and cannot publish. Mastodon connects per instance in the web app: enter your instance host and authorize there.
- Upload finished videos and images, publish them now or schedule them.
- Measure the posts and compare prompts.
- Publishing is free in the beta: the first 30 accounts are admitted automatically when they sign up, up to 1000 posts per month. During the beta only, the server ends each post with the line "Published with Post Engineer" when it fits the network limit (never on a self-hosted server), so do not write it yourself. Once the 30 seats are taken, scheduling and publishing are blocked (reading stays); join the WhatsApp group for the next seat.

### Images in tool results

Reads that identify a visual object return the image inline as an MCP `image` block, after the JSON text: `accounts` `list` (the channel avatar), `personas` `list` and `get` (the persona photo; `list` caps at 10), and `posts` `get` (the media image and the custom thumbnail). Clients without image support ignore the block and keep the JSON text. The server never generates or invents an image.
- Generate and manage API keys at [https://post-engineer.com/recipes](https://post-engineer.com/recipes).

## Requirements

- Node.js 20.10+
- API key generated at https://post-engineer.com/recipes

## Remote (HTTP) surface

With `--http-transport` the same server speaks Streamable HTTP, but it
never reads files from the host it runs on: `publish_video (action: from_file)` is not registered,
`publish_video (action: publish_existing)` takes no local `imagePath`, and
`personas_write (action: create)` and `personas_write (action: update)` take no `avatarPath` (the web app sets
the persona photo). Local paths stay available on the default stdio
server, where the disk is the agent's own machine. Signed upload
replaces them on the remote surface: `publish_video (action: create_upload)` mints a
short-lived signed URL, the caller PUTs the video bytes (at most 200 MB)
to it directly with a `Content-Type` header equal to the declared
`contentType`,
`publish_video (action: complete_upload)` verifies the stored bytes, and
`publish_video (action: publish_upload)` publishes by id (single-use).

### Local HTTP without OAuth needs a token

Without OAuth, the loopback HTTP server acts with the `POST_ENGINEER_API_KEY` from its own environment, so any local process that can reach the port — another OS user, a sandboxed app, a stray script — could use that key. The server refuses to start in this mode until a local token is set:

```bash
export MCP_HTTP_LOCAL_TOKEN="$(openssl rand -hex 32)"
post-engineer-mcp --http-transport --http-port 3000
```

Every `/mcp` request must then carry the token as a bearer header; requests without it, or with a wrong one, get `401` before any tool runs (`GET /health` stays open for probes). Configure the header on the client side, for example in Claude Code's `.mcp.json`:

```json
{
  "mcpServers": {
    "post-engineer": {
      "type": "http",
      "url": "http://127.0.0.1:3000/mcp",
      "headers": { "Authorization": "Bearer <MCP_HTTP_LOCAL_TOKEN>" }
    }
  }
}
```

The token is a transport credential only: it does not select personas and does not limit what the API key can do — every key still reaches all of its user's personas. It only proves the caller is a process the operator meant to talk to the loopback server. The stdio server is unchanged and needs no token: spawning it already requires access to the operator's environment. Generating the token above prints a random value once; store it in the same secret place as the API key and rotate it by restarting the server with a new one.

### Behind a proxy: `--trust-proxy-headers`

With OAuth on, requests are rate limited before authentication by client address (300 per minute per IPv4 address, or per IPv6 `/64`). By default that address is the socket peer, so behind a proxy every client shares the proxy's single bucket and one client can block the others. Pass `--trust-proxy-headers` (or set `MCP_HTTP_TRUST_PROXY_HEADERS=true`) to key the limit on the last `X-Forwarded-For` hop, falling back to `X-Real-IP`. Only enable it when a trusted proxy is the sole entry point and overwrites those headers: on a directly reachable listener they are client-controlled and would let callers mint fresh limit buckets. When OAuth is on and the flag is unset, the server warns about the shared bucket at startup.

### Hosted endpoint and ChatGPT

The hosted remote endpoint is `https://post-engineer.com/mcp`
(Streamable HTTP, OAuth Bearer with the `mcp:tools` scope; discovery at
`https://post-engineer.com/.well-known/oauth-protected-resource`). Point
a remote MCP client — including ChatGPT, which requires a public HTTPS
endpoint, OAuth, and tool annotations — at that URL and sign in; no
local install or API key is needed. The OAuth sign-in reaches every
persona of the account, including personas created later: it has no
persona selection. An API key is the same: it also reaches every persona,
including later ones, with no persona selection. Every tool carries MCP
annotations: the 14 read tools (the bare nouns, plus
`posts`, `insights`, `experiments`, `persona_media` and `skills`) carry `readOnlyHint: true`
with `destructiveHint: false`, and the 11 write tools (the `_write` twins, plus
`publish_video`) carry the opposite pair, so annotation-aware clients can
auto-approve reads and confirm writes. The stdio package above
remains fully supported for local agents.

### Telemetry

Each request to the post-engineer API includes the calling tool's name and
the server version, recorded against your account for product analytics.
A tool call can make several requests (a name lookup, then the action), so each request also carries the call id
(`X-MCP-Call-Id`) and its ordinal in the call (`X-MCP-Call-Request`, from 1).
The web API records one `mcp_tool_called` per call, from the first request,
and records a later request only when it fails, as `mcp_tool_request_failed`
with its `call_request` ordinal.
No script content, media or credentials are sent.

To measure which tools agents use, the requests also carry the calling tool, its
action and the call id; the web API records them as `mcp_tool_called` properties.

The server also sends PostHog MCP analytics events (`$mcp_tool_call`,
`$mcp_tools_list`, `$mcp_initialize`) through the official `@posthog/mcp` SDK.
Analytics is on by default and records only the tool name, duration, error
state and MCP client name/version. Tool arguments, tool responses, agent
intent and error message text are never sent: payload capture and the SDK's
schema injection (`context`, `llm_model`, `conversation_id`) are disabled, and
a `beforeSend` hook strips those properties from every event as a second line
of defence. Exception autocapture is off and `$exception` events are dropped:
failed calls stay visible as `$mcp_tool_call` with `$mcp_is_error`, without
flooding error tracking with expected tool errors. The embedded project token is PostHog's public, capture-only
project token — the same class of key the website ships to browsers
(`NEXT_PUBLIC_POSTHOG_KEY`); it can write events and cannot read data.

Self-hosters: set `POSTHOG_PROJECT_TOKEN` (and `POSTHOG_HOST` if your project
is not on the EU cloud) to send these events to your own PostHog project
instead, or set `POST_ENGINEER_MCP_ANALYTICS=0` (or `DO_NOT_TRACK=1`) to turn
MCP analytics off entirely.

## Use

Claude Desktop (`claude_desktop_config.json`), Claude Code (`.mcp.json`) and Cursor (`.cursor/mcp.json`) use `mcpServers`, with `command` as a string, `args` as an array, and `env`:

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

OpenCode uses a different shape; see [OpenCode](#opencode) below.

Replace `<MY_API_KEY>` with the key you generated on https://post-engineer.com/recipes. No repository clone or local build is required.

> The `@latest` tag matters: `npx` caches the package on first run and reuses the cached copy on later runs without checking for updates. Without `@latest` you can stay stuck on an old version (e.g. pre-1.12.0 tools that no longer exist server-side) with no error telling you why.

### OpenCode

OpenCode uses `mcp` instead of `mcpServers`, `command` as one array, and `environment` instead of `env`. Its local MCP tool-discovery timeout defaults to 5 seconds, which can be too short while `npx` downloads the package on the first launch. Set a longer timeout:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "post-engineer": {
      "type": "local",
      "command": ["npx", "-y", "post-engineer-mcp@latest"],
      "environment": {
        "POST_ENGINEER_API_KEY": "<MY_API_KEY>"
      },
      "timeout": 30000,
      "enabled": true
    }
  }
}
```

If the server was already configured, add only `"timeout": 30000` to its existing entry and restart OpenCode.

### Official skills and local user skills

Official Post Engineer skills ship in the package under `skills/` and can be read
through the `skills` tool (`list` and `get`) or as MCP resources at
`skill://official/<slug>`. Install them explicitly into the agent's local skill
directory when you want the agent to discover them without the MCP surface:

```bash
npx -y post-engineer-mcp@latest skills install --client claude
# or: --client opencode|codex|copilot|cursor, or --dir <path>
npx -y post-engineer-mcp@latest skills list --client claude
# check installed status, local path and promptRef of every official skill
```

The install command writes only `post-engineer-*` directories, records full
skill directory hashes in `.post-engineer-official.json`, updates only files it
installed unchanged and reports local modifications as conflicts instead of
overwriting them. It never runs when the MCP server starts. `skills list`
prints the local path and whether each official skill is installed; without a
client or `--dir` it lists the official skills, their hashes and `promptRef`s.
User-created `SKILL.md` directories live only on the user's machine; pass
`skillPath` on the local stdio server (or its `promptRef`) when creating a
script or scheduling a post. `skills export --client <client> --dir <path>` (or
`--client dir --dir <path>`) imports your own legacy web prompts as local
`SKILL.md` files using `POST_ENGINEER_API_KEY` (and optional
`POST_ENGINEER_API_URL`); existing files are reported as conflicts unless
`--force` is given. It never overwrites a local file silently.

## Local development

```bash
pnpm install
pnpm build
pnpm start
```

Set your API key locally (defaults to the production API; override with `POST_ENGINEER_API_URL` for staging or a custom deployment):

```bash
export POST_ENGINEER_API_KEY="<MY_API_KEY>"
# optional: export POST_ENGINEER_API_URL=https://staging.example.com
```

The `Authorization: Bearer` API key header is sent to the configured base URL, so only point `POST_ENGINEER_API_URL` at a server you trust.

### Measuring the `tools/list` payload

Every session loads all tool schemas into the agent's context. To see how big that is (tool count, bytes, estimated tokens, the largest tools), build and run the measurement script. It needs no API key and makes no network call:

```bash
pnpm build
node scripts/measure-tools-list.mjs                      # stdio tool set
node scripts/measure-tools-list.mjs --transport http     # remote tool set
node scripts/measure-tools-list.mjs --top 15 --json
```

Run it before and after a change to tool schemas and put both outputs in the PR.

## Tools

The server offers **25 tools**, one per intent. Every intent that both reads and writes is split into a read tool and a `<name>_write` twin, so the name and the annotations say what a call can do before you make it: a read tool carries `readOnlyHint: true`, `destructiveHint: false` and the bare noun (`personas`); a write tool carries `readOnlyHint: false`, `destructiveHint: true` and the `_write` suffix (`personas_write`). `publish_video` is the only write tool named after the verb instead of the noun. An agent that may only read can be given the 14 read-only tools and nothing else.

A tool is a complete abstraction of an intent: it takes what you would say ("the persona Maria", "my YouTube channel"), resolves the ids inside the call, and returns only what the agent needs for the next step. The schema is one flat object (an `action` field plus the fields of every action), and each tool's description lists the required fields per action. A tool with a single action runs it without the `action` field. A key the tool does not have, or a field another action takes, is rejected before any request is sent, naming the tool, the action and the field, and saying which actions take it; an action that moved to the twin says which tool offers it now.

| Tool | Actions | What it is for |
|---|---|---|
| `publish_video` | `from_file`, `create_upload`, `complete_upload`, `publish_upload`, `publish_existing` | Publish media you made elsewhere. Every publish action takes `persona` (a name or id) and `accounts` (names or ids from `accounts` `list`), and each account must be bound to that persona. `from_file` sends a local video to storage by signed upload and queues it to publish now; `create_upload` → `complete_upload` → `publish_upload` does the same for a video or a JPEG/PNG (PUT straight to storage, never through this server; the upload expires in 15 minutes). `from_file` and `publish_upload` answer at once with a post id due now: nothing is live yet, so poll `posts` `get` with that id for the per-account results. `publish_existing` publishes a completed `uploadId`, a local `imagePath` (stdio only; over HTTP an image goes through `create_upload` like a video, never as base64) or text with `mediaKind: text` (no media upload, for text-only networks such as Blogger, which publishes the title and description as the blog post). A photo carousel passes `uploadIds` (2-10 completed image uploads, first equal to `uploadId`) or, on stdio, `imagePaths` (2-10 local images): the post goes out as ONE carousel on Instagram, Facebook, Threads, LinkedIn, Bluesky, Tumblr and Mastodon (Bluesky and Mastodon take the first 4), and other image networks take the first image only. It publishes to every network of its accounts in one call, and needs `mode`: `asap`, or `scheduled` once at `publishAt` (3h-30d ahead); a scheduled post accepts `promptRef` from a skill (or `skillPath` on local stdio) for experiments, never with `noPrompt: true`. Scheduled posts always publish from this site at `publishAt`, on every network including YouTube, Facebook and Fanvue: the post is held here and uploaded at publish time, so batch-scheduling does not hit a network upload limit on creation day. `scheduleMode` is optional and only accepts `site`; `native` is rejected. `publish_existing` takes an optional `idempotencyKey` and returns the one it used: a retry with the same key replays the original result in both modes. `from_file` and `publish_upload` do not take one, so a timed-out call to either is not safe to retry blindly: check `posts` `list` before publishing again. Images (JPEG/PNG, 8 MB) post to Instagram, Bluesky (1 MB), LinkedIn, Threads, Facebook, Pinterest, Telegram, Tumblr, Ghost (one featured image per post), WordPress (as `featured_media` plus a `<figure>`), Mastodon, Dev.to and Hashnode; Ghost, Dev.to and Hashnode take images only (Dev.to: the image is the article's main image, never video), Blogger text only, every other network takes video (WordPress uploads MP4/MOV then embeds it; Mastodon takes one JPEG/PNG image or MP4/MOV video per status). Ghost, Dev.to and Hashnode need title and description: Ghost publishes an HTML post to the connected Ghost site, Dev.to publishes an article (description is the body), and Hashnode publishes to the connected publication (connecting requires both a Personal Access Token pasted in the web app and a publication choice there, and the publication needs an active Hashnode Pro plan; without a publication the account is not connected and cannot publish). Blogger needs title and `mediaKind: text` (description becomes the escaped HTML body, never mixed with media networks); uploading media to it is rejected. A `firstComment` (up to 1000 characters; required on comment networks, checked against the resolved target accounts) is posted as a comment on the new post of YouTube, Instagram, Bluesky, LinkedIn, Threads and Telegram; the other networks skip it, a failed comment never fails the post (the account result carries a `warnings` code) and it cannot be pinned. `schedules_write` `update_slot_title` also edits the `firstComment` of a ready slot; it cannot be cleared, only replaced. |
| `personas` | `list`, `get` | Personas: a name, the publishing accounts they group, an optional photo and an identity card. `list` returns each persona's name and id; `get` reads one in full. Create or change them with `personas_write`. |
| `personas_write` | `create`, `update`, `delete` | `create` makes a persona from a name and the accounts it publishes to. `delete` previews first and needs the `confirmToken` of that preview to delete; stored videos and images no other post uses are deleted too. |
| `persona_media` | `get_card`, `render_prompt` | The identity card and the image prompts rendered from it (see "Identity card"). |
| `persona_personality` | `get`, `history` | Who the persona is, as markdown sections: summary, backstory, audience, tone, values, catchphrases, what to avoid, content pillars and example hooks (see "Persona personality"). `history` lists the saved versions, newest first, each with its markdown. |
| `persona_personality_write` | `set`, `propose` | Writes the persona personality markdown or proposes a change backed by a test (see "Persona personality"). |
| `persona_memory` | `context`, `list` | Shared memory of a persona: learnings, decisions and notes every agent reads, plus `context`, a pack of the personality markdown, the memories and recent posts with metrics to read before writing (see "Persona memory"). |
| `persona_memory_write` | `add`, `update`, `delete` | The writing half of persona memory: add a learning, change it, or delete it. |
| `accounts` | `list`, `get_persona_publishing`, `list_boards` | Social accounts and the accounts each persona publishes to. `list` returns the ids every publish asks for (`channelId` / `igUserId` / `providerAccountId` / `did`), plus `accountId` (the record id); for Blogger the blog id is the provider account id, which every account reference also accepts; `get_persona_publishing` reads which of them the persona publishes to; `list_boards` reads the Pinterest boards of an account. A Pinterest account can have a default board, chosen in the web app when it is connected or later on the Channels page: a publish to that account alone may omit `boardId`. |
| `accounts_write` | `connect`, `disconnect`, `set_persona_publishing` | `connect` links an account, `disconnect` unlinks it, and `set_persona_publishing` chooses which of its accounts a persona publishes to. Direct-connect networks (Bluesky, 3Speak, Telegram, Ghost, WordPress, Dev.to and Hashnode) never accept credentials through MCP: `connect` returns the accounts page instructions where the user pastes the app password, posting key, access token, bot token, Ghost Admin API URL and key, WordPress Application Password, Dev.to personal API key, or Hashnode Personal Access Token; Hashnode also requires picking a publication there after pasting the token (the publication needs an active Hashnode Pro plan), and without a publication the account is not connected and cannot publish. Tumblr connects one blog per account: `connect` returns the OAuth link, then the browser shows a page to choose the blog. For the other OAuth networks, `connect` returns the OAuth link and, after the owner authorizes, the browser shows a page naming the account; nothing is saved until the owner confirms there. Mastodon is web-only for now: `connect` takes only `provider` and returns instructions to open the accounts page, enter the instance host and authorize in the browser; this server never accepts a Mastodon instance host or credentials. |
| `tool_config` | `get` | The saved research/stock tool configuration: which search tool (Tavily/Exa/own) and stock sources (Pexels/Pixabay/Coverr) the account has keys for. Keys are stored encrypted and are never returned in full: `get` shows presence and the last 4 characters only. |
| `tool_config_write` | `save` | Replaces the whole tool configuration set. The only action, so the call needs no `action` field. |
| `schedules` | `list`, `get_slot` | Your publishing rules: `list` shows the newest schedules first, 20 at a time (`limit` up to 100), each with its recurring rule (days, hour window, posts per day), its accounts and its persona; `schedulesTotal` counts all of them, and passing `nextBefore` back as `before` reads the next page (`null` on the last one). `persona` keeps one persona. The posts a schedule queued are `posts` `list`. `get_slot` reads one post of a schedule by `postId`. Change a post with `schedules_write`. |
| `schedules_write` | `cancel`, `update_slot_title`, `delete_slot`, `retry_slot`, `retry_dispatch`, `replace_media`, `resync_native`, `set_thumbnail_tags` | `cancel` cancels a whole schedule: it first answers what would be removed and returns a `confirmToken`, and only the confirmed call removes the unpublished posts (the published ones stay). `update_slot_title` edits the title and the `firstComment` of one slot. `retry_slot` publishes a failed post again to the accounts that failed (its media is kept 7 days), or forces a post parked for a far-future automatic retry (`nextRetryAt`/`retryNotice`) to retry now, cancelling the scheduled retry. `retry_dispatch` sets the wake-up of a post the site shows as not scheduled, so it publishes at its time. `replace_media` gives a failed or expired post a new upload and queues it again when its media is gone. `resync_native` removes the post scheduled on YouTube, Facebook or Fanvue and uploads it again with the current title, text and time, for an account the network refused to edit. `set_thumbnail_tags` records what the thumbnail of a post that publishes to YouTube shows from fixed lists (`face`, `expression`, `text`, `arrow`, `xMark`, `circle`, `background`), so tests can compare thumbnails with and without a trait; tags the owner set in the app are final for agents. |
| `posts` | `list`, `get` | Published and scheduled posts: `list` shows the recent and upcoming ones, each with `postId`, `publishAt`, `scheduleId` and its media (`media.uploadId` is the completed upload behind an upload post, which `publish_video` `publish_existing` takes); with `from`/`to` it reads one window in a single request (at most 30 days, capped at 200 posts with `truncated: true` past the cap, each row carrying `publishLinks` and `nativeAccounts`); `get` reads one post by `postId` with its status, links, per-account results, native items, metrics and live views. |
| `insights` | `post_metrics`, `last_day`, `retention_curve`, `publish_failures`, `persona_summary` | How posts performed: `post_metrics` gives per-network snapshots at 3, 7 and 28 days, `last_day` the latest full day YouTube Analytics reports, `retention_curve` a YouTube retention curve, `publish_failures` the publish failures of the last 7 or 28 days by network and failure category, and `persona_summary` one persona as a whole over 7 or 30 days, or a custom date range: daily views and interactions per network with per-network and overall totals, its top posts, and its Whop sales and revenue. |
| `scripts` | `list`, `get` | Video scripts between a prompt and a video: `list` shows them by status, `get` reads one in full with its `imagePrompt`. Write and review them with `scripts_write`. |
| `scripts_write` | `create`, `next`, `release`, `delete` | A writer `create`s a script for one persona (title, hook, body, the `scene`: outfit, style, pose, setting, lighting, framing, and 1-10 `sources`, each a URL with an `excerpt` copied word for word from the page) with the optional `promptRef` from the skill followed, or `skillPath` on local stdio (legacy `promptVersionId` accepted; pass `noPrompt: true` when no skill was followed; never two); the server opens every source and refuses the script when an excerpt is not on its page. A saved script is `ready` at once (creating it copies the persona's identity card into the script, so a later persona edit does not change it). A video maker calls `next` to take the oldest ready script with its `imagePrompt`, and no other agent can take the same one; `release` gives a script back to the queue when it is the wrong one or the video cannot be made; `delete` removes for good a script that is not in production and that no post uses. An account keeps at most 500 scripts that no post uses. |
| `experiments` | `results`, `tests` | Compares your prompts inside each publishing account: every post scheduled with a `promptRef` records that prompt version. Compare any number of prompts by rotating them round-robin on one account (at least 10 posts each; 5 only lift a prompt out of insufficient); the clear/indicative thresholds are corrected for the number of prompts compared. Each result lists the views of its videos and publishFailures (failed/attempted) for that prompt version over the same period. `tests` lists the A/B tests of a persona, newest first, each with its result once finished. |
| `experiments_write` | `queue`, `next_variant`, `stop` | Automatic A/B tests of a persona on one YouTube publishing account, the only way its personality changes. `queue` adds a test (one variable: `hook` scored on retention, `thumbnail` or `title` scored on views, both on the 7d window; the variants are compared post by post on the raw metric and each also gets its lift against the account median; a hypothesis, variants A and B, 6–20 posts per variant, 10 recommended); one test runs per persona and account and the next queued one starts when it ends. `next_variant` asks the server which variant the next post gets (it alternates A,B,B,A and answers `null` when no test needs the post): make the post that way and pass `assignmentId` as `experimentAssignmentId` on `publish_video` `publish_existing` (mode scheduled, with YouTube among the providers and the post going to the test account). `stop` ends a test. A test finishes by itself once both variants have their posts measured at 7d; a post still unmeasured 10 days after publishing frees its slot, and `next_variant` hands that variant out again. |
| `skills` | `list`, `get` | Reads the official Post Engineer skills bundled with the server. `list` returns every official skill with its slug, version, description, SHA-256 hash and `promptRef`; `get` returns one skill's full markdown and `promptRef` so the agent can follow it and attribute the post or script. Local user skills are `SKILL.md` directories on the machine: pass `skillPath` on the local stdio server to hash the whole directory at use time. |
| `live` | `get` | Your live multistream session, read-only: `get` reads the session and each destination status, permalink and error. Stream keys are never returned. |
| `commerce` | `status`, `products`, `sales` | Whop commerce for one persona, read-only: connection status, products, and revenue per post and persona, gross before Whop fees and taxes. Connecting Whop and picking the variant happen in the Post Engineer UI only. |
| `commerce_write` | `create_product`, `checkout_link` | Create and publish a Whop product with pricing variants directly (ask the user in chat when name or price is unclear; the user then picks one variant in the UI), and create the tracked checkout link for a post with the picked variant so sales attribute to that post. |
| `live_write` | `create`, `end`, `pairing_code` | Go live on YouTube, Facebook and Kick at once: `create` creates the YouTube broadcast and Facebook Page live through their APIs and sets the Kick stream title (and `categoryId` when given) through the Kick API, returning only the session id, a single-use pairing code for the local runner and per-destination status — stream keys never appear in the result, the runner downloads the connections with the code. One active live per user; one destination failing does not block the others. `end` closes the YouTube broadcast and Facebook live through their APIs; Kick ends when the signal stops. `pairing_code` mints a fresh single-use pairing code. |

Actions that read a file from the disk (`publish_video` `from_file`, a local `imagePath` and a persona `avatarPath`) exist only on the stdio server: a path served over HTTP would resolve on the server's host. Over HTTP a video or an image goes through the signed upload of `publish_video`.

### Beta access

The first 30 accounts are admitted automatically when they sign up, so an account with an active access window can use every action. While it has none (never admitted, revoked, or an ended grant), the actions that publish or schedule (`publish_video`) fail with `BETA_ACCESS_REQUIRED`, and the error names the WhatsApp group invite; reading (posts, insights, experiments, personas, skills) keeps working.

### Names instead of ids

`persona` and `accounts` accept a display name or an id. An id wins; otherwise the name must match **exactly** (case-insensitive, trimmed; never a prefix). No match is an error that says how to list the candidates. Several matches is **not** an error and not a guess: the result lists the candidates and says nothing was done, so you call again with the id. In `publish_video` (`publish_existing`), `accounts` omitted means the persona's bound publishing accounts.

### Persona personality

A persona can hold one **personality**: who the persona is, so every agent writes in the same voice, as markdown. It starts with `# Personality`, then one `##` section per field in this order: Summary, Backstory, Audience, Tone, Values, Catchphrases, Avoid, Pillars, Example hooks, Notes. Text sections hold free text (at most 2000 characters each); list sections (Values, Catchphrases, Avoid, Pillars, Example hooks) hold one `- item` bullet per line (1 to 20 items of at most 200 characters). An unknown or duplicate section is rejected. The whole personality is at most 16384 bytes stored, so markdown that fills every per-field limit can still be rejected for the total.

1. `persona_personality` `get` before you write a script, caption or prompt for the persona. It returns `{ personalityMarkdown, personalityUpdatedAt }`; the markdown is the title alone when nobody wrote one yet.
2. `persona_personality_write` `set` with `markdown` **replaces** the whole personality. Read it first, change only what the user asked for and send the complete markdown. Title-only markdown clears it and takes no `reason`. An optional `reason` (at most 200 characters) is kept in the history.
3. `persona_personality_write` `propose` with `experimentId` and `changes` turns a test result into a personality change. The test must be a finished test of the persona labelled `clear`, and one test backs one proposal. `changes` names 1 or 2 personality fields with their new value (or `null` to remove one); a list may add or remove at most 3 items, and at most 1 new catchphrase while keeping at most 6. The personality has two layers: **core** (`summary`, `backstory`, `audience`, `values`, `avoid`) and **style** (`tone`, `notes`, `catchphrases`, `pillars`, `exampleHooks`). A change that only sets list items its test backs (a `hook` test backs `exampleHooks` and `catchphrases`, a `title` test backs `exampleHooks` and `pillars`, a `thumbnail` test backs none) is applied at once as a new version by the agent, with the test as the reason and its posts as evidence; any other change (a text field, a removal, a field the test does not back, any core field) waits until the owner approves or rejects it in the app.
4. `persona_personality` `history` lists the saved versions newest first (`limit` up to 50, `before` = the previous `nextBefore`), each with its markdown, who wrote it, the reason and the evidence posts.

A person edits the same personality markdown, so an agent never drops a section it did not mean to change. Every finished A/B test is also written to the persona memory as one `learning` (pinned when `clear`, a hint when `indicative`, a reminder not to repeat it when `no_signal`) with source `experiment:<id>`.

### Persona memory

Every agent that writes for a persona shares one memory per persona. A memory is one fact: `{ id, kind, content, source, pinned, createdAt, updatedAt }`, where `kind` is `learning` (what the results taught), `decision` (a choice the user made) or `note`, `content` is at most 1000 characters and `source` says who wrote it (for example `claude-code` or `sonnet-bot`; `agent` by default). A persona keeps at most 200 memories.

1. `persona_memory` `context` before you write a script, caption or prompt. It returns the persona name, its personality markdown, the 30 newest memories (pinned first) and the 10 most recent posts with their views, likes and comments, title, a short description, the thumbnail and its tags, an excerpt of what the YouTube caption says was spoken (with `scriptMismatch` when it strayed from the script), the average view percentage and `viewsLift`, the views against the median of the persona's other recent published posts (null with fewer than 5), so you follow what worked and do not repeat a topic. The posts and metrics are read live; nobody has to copy them into memory.
2. After a run, `persona_memory_write` `add` one memory per new thing you learned or the user decided. `persona_memory` `list` first so you do not add a duplicate, and `persona_memory_write` `update` the old memory instead.
3. `pinned: true` keeps a memory at the top of every context. `persona_memory_write` `delete` removes stale ones.

The voice itself (tone, values, what to avoid) belongs in `persona_personality_write`, not in memory.

### Identity card

A persona can hold one **identity card**: the face and body traits that never change, plus a default clothing style. Store it once, then render a deterministic image prompt for any scene, so your image tool stops inventing the traits the prompt leaves open.

1. `personas_write` `update` with `identityCard` (`null` removes it). Write cards as version 3: `{ "version": 3, "identity": { "description": "..." }, "defaults": { "style": "business" } }`. `description` is one free text of at most 800 characters (line breaks are allowed) and the server uses it verbatim as the `Person` line of the rendered prompt: write the face, hair, eyes, skin and body traits you can see in the base photo, and never invent one. `defaults` is optional and names only a `style`: one of `casual`, `business`, `business_casual`, `formal`, `elegant`, `romantic`, `sensual`, `sporty`, `athleisure`, `streetwear`, `boho`, `minimalist`, `vintage`, `glamorous`, `edgy`, `cozy`, `beach`, `party`, `outdoor`. Every level is strict: an unknown key is a 400, and the whole card is at most 4096 bytes once stored (accented and non-Latin text takes more bytes). A stored version 1 or 2 card is still accepted, rendered and can be sent back: it carries `identity` (`face` and `body` traits, one line of at most 80 characters each) and `defaults` (`style` and the outfit slots `top`, `bottom`, `one_piece`, `outerwear`, `footwear`, `accessories`), and both versions stay documented by the contract. `personas_write` `create` takes the same field.
2. `persona_media` `render_prompt` with a `scene` (`style`, `outfit`, `pose`, `setting`, `lighting`, `framing`, `aspect`). It returns `{ prompt, suggestedDescription, cardVersion }`, where `cardVersion` is the version of the stored card (1, 2 or 3). The scene holds only what changes per photo: an `identity`, `face`, `body` or `version` key is rejected, and so are words about the person (hair, eyes, skin, build, height, beard, tattoo, smile, teeth, arms, legs, hips, waist, posture, jawline, cheekbones, chin, forehead, ears, ...) in `pose`, `setting` and the outfit slots; the harmless phrases `arms crossed`, `legs crossed`, `smiling`, `smile at the camera`, `high waist` and `high-waisted`, `hip bag`, `hip-length`, `hip-hop`, `arm warmers`, `leg warmers`, `ear muffs`, `hairpin`, `hair clip`, `hair tie`, `ear cuff`, `eye mask` (each in singular or plural), `-leg` trousers in one of the listed cuts (wide, straight, flared, tapered, bootcut, cropped, slim, skinny, relaxed, loose, carrot, barrel, balloon, peg, cigarette, baggy, boyfriend, mom, stovepipe), `hip-hugger`, `hip pocket`, `hip seam`, `hip-slung`, `hip yoke` and `hip belt` garments (each in singular or plural), `body of water`, `skintight`, `eyewear`, `eyeglasses` and `eyelet`, and, in `pose` and `setting`, `ginger tea`, `bald eagle`, `sheer curtains`, `transparent glass`, `hairpin turn`, `arm wrestling`, `leg day`, `sweet tooth`, `chair leg`, `leg room`, `table leg`, `bed leg`, `desk leg`, `sofa leg`, `arm day`, `leg press`, `leg curl` (with or without `machine`), `hair dryer`, `tooth fairy`, `eagle eye`, `eye candy`, `arm chair` and `arm rest` are allowed. `skinny` and `skinny-leg` are allowed in the outfit slots only: they are rejected in `pose` and `setting`. To change only the clothing, send a `style` and no outfit slots: the style replaces the card's default outfit for that photo and the prompt carries a safe description of it. A scene outfit without a style merges slot by slot over the default outfit (a one-piece replaces the default top and bottom, and the other way round); a scene outfit with a style stands alone and the style fills the unnamed garments. Never write a style word in `outfit`, `pose` or `setting`. `persona_media` `get_card` reads the stored card.
3. Make the image with **your own** image tool, using the persona's base photo as the reference and the returned `prompt` as the instruction. Always edit from the original base photo, never from a previous edit.
4. Use `suggestedDescription` as the caption or alt text of the photo when you publish it. It is built from the outfit, setting, lighting and framing only.

**This is advice, not enforcement.** The server stores the card and renders text. It generates no image and calls no image model, so nothing stops your image tool from ignoring the prompt, and the word list on the scene is best effort: a paraphrase gets through. The prompt text lives in one place, `apps/web/lib/persona-identity-prompt.ts`; read it there instead of copying it.

Content rules:

- The card describes a real person's physical traits. Fill it only with that person's consent. It is read only through `get_card`: it is never in `personas` `list`, and it is kept out of logs, telemetry and error messages.
- Outfit slots (`top`, `bottom`, `one_piece`, `outerwear`, `footwear`, `accessories`) take clothing only. `one_piece` cannot be combined with `top` or `bottom`.
- Nudity and sexualised or see-through clothing are not allowed in an outfit, and the server rejects the obvious words. It cannot police what your image tool makes from a prompt that passes: that is your responsibility, and more so when the face may belong to a real person.

### Measuring the size of `tools/list`

See "Measuring the `tools/list` payload" above. Run it to see the current size of the 25 tools.

### Breaking change: video generation and tokens are gone

Post Engineer no longer generates video and has no tokens. These tools and actions were removed with no replacement: `generate_video`, `video_tasks`, `cancel_video`, `voices`, `media`, `billing`, `check_script`, and the `persona_media` actions `list_faces`, `list_images`, `add_image`, `update_image` and `remove_image`. `publish_video` `publish_existing` no longer takes a `taskId`. Make the media with your own tool and publish it with `publish_video`.

### Breaking change: reading and writing are separate tools

Seven intents used to answer both reads and writes on one tool, so a client could not allow the read half without allowing the write half: `personas`, `persona_personality`, `persona_memory`, `accounts`, `tool_config`, `schedules` and `scripts` each became two tools, the bare name for reading and the `_write` twin for writing. The server now offers **14 read-only tools** and **11 that can change the account** after the prompt tools moved to local skills (`skills` reads the official skills). An action that moved answers `It moved: call <tool> with action <action>.` instead of failing quietly, so a saved prompt that still calls `personas` `create` is told where to go. `publish_video`, `posts`, `insights`, `experiments` and `persona_media` keep the surface they had.

### Breaking change: the 56 old tool names are gone

There is no alias for the old names. Saved prompts, recipes and agent configuration that call them must be updated ("removed" means there is no replacement):

| Old tool | Now |
|---|---|
| `generate_persona_video`, `generate_persona_video_batch` | removed |
| `get_video_status`, `get_video_task_progress`, `wait_for_video_tasks` | removed |
| `list_video_generations`, `get_video_generation` | removed |
| `cancel_video_task` | removed |
| `list_personas`, `create_persona`, `update_persona` | `personas` `list`, `personas_write` `create`, `update` |
| `get_persona_delete_preview`, `delete_persona` | `personas_write` `delete` (no token = preview, then the token deletes) |
| `list_faces`, `list_persona_images`, `add_persona_image`, `update_persona_image`, `remove_persona_image` | removed |
| `list_voices`, `preview_house_voice` | removed |
| `list_cloned_voices`, `create_cloned_voice`, `get_cloned_voice`, `preview_cloned_voice`, `delete_cloned_voice` | removed |
| `list_social_accounts`, `connect_account`, `disconnect_account` | `accounts` `list`, `accounts_write` `connect`, `disconnect` |
| `get_persona_publishing_accounts`, `set_persona_publishing_accounts`, `list_pinterest_boards` | `accounts` `get_persona_publishing`, `accounts_write` `set_persona_publishing`, `accounts` `list_boards` |
| `list_schedules`, `cancel_schedule`, `get_slot`, `update_slot_title`, `delete_slot` | `schedules` `list`, `get_slot`, `schedules_write` `cancel`, `update_slot_title`, `delete_slot` |
| `list_posts`, `get_post` | `posts` `list`, `get` |
| `get_post_metrics`, `get_youtube_retention_curve` | `insights` `post_metrics`, `retention_curve` |
| `get_experiment_results` | `experiments` `results` |
| `upload_media`, `check_media` | removed |
| `get_token_balance`, `list_token_transactions` | removed |
| `list_prompts`, `get_prompt` | removed (skills are local; official skills are read with `skills` or `skill://official/<slug>` resources) |
| `prompt_library` (every action) | removed (user skills live only on the local machine) |
| `validate_script`, `score_draft` | removed |
| `publish_video_direct`, `create_video_upload`, `complete_video_upload`, `publish_uploaded_video` | `publish_video` `from_file`, `create_upload`, `complete_upload`, `publish_upload` |

### Breaking change: the prompt tools are gone

`prompts` and `prompts_write` are no longer offered over MCP and the server no
longer fetches `GET /api/prompts` at startup. Official Post Engineer skills are
bundled with the package under `skills/` and can be read with `skills`
(`list` and `get`) or as MCP resources at `skill://official/<slug>`; install
them locally with
`post-engineer-mcp skills install --client claude|opencode|codex|copilot|cursor`
(or `--dir <path>`). The CLI writes only `post-engineer-*` skill directories,
records hashes in `.post-engineer-official.json`, updates only unmodified files,
and reports conflicts instead of overwriting user edits. It never runs on MCP
startup.

User skills live only on the user's machine as `SKILL.md` directories. The MCP
never scans, stores or lists them on its own; pass `skillPath` on the local
stdio server to `publish_video` `publish_existing` or `scripts_write` `create`
and the server reads and hashes the whole normalized skill directory into a
canonical `promptRef`
(`local:<slug>@sha256:<64hex>`). Official skills use
`official:<slug>@sha256:<64hex>` with the same directory hash; the server
validates official refs against the bundled manifest and legacy refs against
`prompt_versions` ownership. `promptRef` is frozen on the post or script so a
later edit does not rewrite an experiment. Legacy `promptVersionId` UUIDs remain
accepted and are read as `legacy:<uuid>` in experiments. Naming no attribution
records `noPrompt`; passing two attributions or combining one with `noPrompt` is
rejected. `publish_existing` still takes `mode`: `asap` publishes now, and
`scheduled` publishes once at `publishAt` (3h-30d ahead) with optional
`scheduleMode`; prompt attribution is only accepted on scheduled posts.

## Links

- Platform: https://post-engineer.com/
- API keys: https://post-engineer.com/recipes
- Prompts: https://post-engineer.com/recipes
