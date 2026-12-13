# Post Engineer MCP Server

Public MCP (Model Context Protocol) server for [Post Engineer](https://post-engineer.com/). It lets AI agents (Claude, Cursor, Codex, and OpenCode) upload media you made elsewhere, publish it now or schedule it, measure the posts and compare prompts on your Post Engineer account. Post Engineer does not generate video.

Post Engineer is open source under the Apache License, Version 2.0 (see
[LICENSE](../../LICENSE) in the repo root). You can self-host the whole
platform on your own VPS (see
[docs/SELF_HOSTING.md](../../docs/SELF_HOSTING.md)) instead of using the
hosted platform.

## What is https://post-engineer.com/?

[https://post-engineer.com/](https://post-engineer.com/) is the Post Engineer web platform. You use it to:

- Create an account and log in.
- Group publishing accounts into personas (a name, an optional photo and an identity card).
- Connect YouTube / Instagram / LinkedIn / Threads / Facebook Pages / Bluesky / 3Speak / Rumble / Fanvue / Pinterest / Telegram accounts.
- Upload finished videos and images, publish them now or schedule them.
- Measure the posts and compare prompts.
- Publishing is free during the closed beta: until your account is admitted (request access on Discord), scheduling and publishing are blocked (reading stays).
- Generate and manage API keys at [https://post-engineer.com/recipes](https://post-engineer.com/recipes).

## Requirements

- Node.js 20.10+
- API key generated at https://post-engineer.com/recipes

## Remote (HTTP) surface

With `--http-transport` the same server speaks Streamable HTTP, but it
never reads files from the host it runs on: `publish_video (action: from_file)` is not registered,
`publish_video (action: publish_existing)` takes no local `imagePath`, and
`personas (action: create)` and `personas (action: update)` take no `avatarPath` (the web app sets
the persona photo). Local paths stay available on the default stdio
server, where the disk is the agent's own machine. Signed upload
replaces them on the remote surface: `publish_video (action: create_upload)` mints a
short-lived signed URL, the caller PUTs the video bytes (at most 200 MB)
to it directly with a `Content-Type` header equal to the declared
`contentType`,
`publish_video (action: complete_upload)` verifies the stored bytes, and
`publish_video (action: publish_upload)` publishes by id (single-use).

### Hosted endpoint and ChatGPT

The hosted remote endpoint is `https://post-engineer.com/mcp`
(Streamable HTTP, OAuth Bearer with the `mcp:tools` scope; discovery at
`https://post-engineer.com/.well-known/oauth-protected-resource`). Point
a remote MCP client — including ChatGPT, which requires a public HTTPS
endpoint, OAuth, and tool annotations — at that URL and sign in; no
local install or API key is needed. The OAuth sign-in reaches every
persona of the account, including personas created later: it has no
persona selection. To limit an agent to some personas, use the stdio
package with an API key that selects them. Every tool carries MCP annotations
(`readOnlyHint` for `posts`/`experiments`/`persona_media`, `destructiveHint` for
`personas`/`persona_bible`/`persona_memory`/`accounts`/`schedules`/`insights`/`prompts`/`publish_video`/`tool_config`/`scripts`, `openWorldHint`
throughout) so annotation-aware clients can auto-approve reads and confirm
writes. Annotations are per tool, so a tool with a destructive action is
destructive for all its actions. The stdio package above
remains fully supported for local agents.

### Deployment (remote HTTP service)

The repo ships the deploy unit but does not deploy it:
`apps/mcp/docker-compose.yml` (service `mcp`, container
`post-engineer-mcp`) publishes only `127.0.0.1:8081` on the host behind
the Caddy edge proxy, requires `MCP_OAUTH_ISSUER` and `MCP_RESOURCE`
at startup (compose refuses to start without them, and the server
refuses a non-loopback bind without OAuth), and health-checks
`GET /health`. `apps/mcp/Dockerfile` builds the image from the
monorepo root. The public route is `https://post-engineer.com/mcp`;
see the Caddy example in
[docs/SELF_HOSTING.md](../../docs/SELF_HOSTING.md). Run it with
`MCP_OAUTH_ISSUER=<issuer> MCP_RESOURCE=https://post-engineer.com/mcp docker compose up -d --build`
from `apps/mcp/`.

### Telemetry

Each request to the post-engineer API includes the calling tool's name and
the server version, recorded against your account for product analytics.
A tool call can make several requests (a name lookup, then the action), so each request also carries the call id
(`X-MCP-Call-Id`) and its ordinal in the call (`X-MCP-Call-Request`, from 1).
The web API records one `mcp_tool_called` per call, from the first request,
and records a later request only when it fails, as `mcp_tool_request_failed`
with its `call_request` ordinal.
No script content, media or credentials are sent. The server itself never
contacts any analytics service.

To measure whether agents use the recipes, the requests of the recipe-aware
tools (`prompts (action: list)`, `prompts (action: get)`, `personas (action: create)`, `personas (action: list)`,
`accounts (action: list)`) also carry:

| Header | Value |
| --- | --- |
| `X-MCP-Session-Id` | Random id of this server instance (one stdio connection; one request over HTTP, which is stateless) |
| `X-MCP-Transport` | `stdio` or `http` |
| `X-MCP-Nudged-By` | The last tool whose result showed the recipe nudge, or `none` |
| `X-MCP-Recipes-Known` | `true` once the agent listed or fetched a recipe |
| `X-MCP-Recipe-Fetched` | The last recipe slug `prompts (action: get)` returned, or `none` |
| `X-MCP-Recipe` | The recipe slug of this call (`prompts (action: get)`'s slug) |

The web API records them as `mcp_tool_called` properties; a slug that is not
a hub slug is recorded as `unknown`.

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

> **The server accepts exactly one MCP version.** Every release of this package ships together with the server that expects it, and any other version gets HTTP 426 `MCP_VERSION_MISMATCH` on every call, with the exact version to install (for example `npx -y post-engineer-mcp@1.52.560`). A long-running agent keeps the version it started with, so restart the MCP when you see that error; with `@latest` the restart picks up the right version. Versions are `MAJOR.MINOR.PR`: the patch number is the pull request that last changed this package.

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

## Local development

```bash
pnpm install
pnpm build
pnpm start
```

Set your API key locally (defaults to the production API; override with `POST_ENGINEER_API_URL` for staging/self-hosted):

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

The server offers **23 tools**, one per intent. Every intent that both reads and writes is split into a read tool and a `<name>_write` twin, so the name and the annotations say what a call can do before you make it: a read tool carries `readOnlyHint: true`, `destructiveHint: false` and the bare noun (`personas`); a write tool carries `readOnlyHint: false`, `destructiveHint: true` and the `_write` suffix (`personas_write`). `publish_video` is the only write tool named after the verb instead of the noun. An agent that may only read can be given the 13 read-only tools and nothing else.

A tool is a complete abstraction of an intent: it takes what you would say ("the persona Maria", "my YouTube channel"), resolves the ids inside the call, and returns only what the agent needs for the next step. The schema is one flat object (an `action` field plus the fields of every action), and each tool's description lists the required fields per action. A tool with a single action runs it without the `action` field. A key the tool does not have, or a field another action takes, is rejected before any request is sent, naming the tool, the action and the field, and saying which actions take it; an action that moved to the twin says which tool offers it now.

| Tool | Actions | What it is for |
|---|---|---|
| `publish_video` | `from_file`, `create_upload`, `complete_upload`, `publish_upload`, `publish_existing` | Publish media you made elsewhere. Every publish action takes `persona` (a name or id) and `accounts` (names or ids from `accounts` `list`), and each account must be bound to that persona. `from_file` sends a local video to storage by signed upload and queues it to publish now; `create_upload` → `complete_upload` → `publish_upload` does the same for a video or a JPEG/PNG (PUT straight to storage, never through this server; the upload expires in 15 minutes). `from_file` and `publish_upload` answer at once with a post id due now: nothing is live yet, so poll `posts` `get` with that id for the per-account results. `publish_existing` publishes a completed `uploadId` or a local `imagePath` (stdio only; over HTTP an image goes through `create_upload` like a video, never as base64) to every network of its accounts in one call, and needs `mode`: `asap`, or `scheduled` once at `publishAt` (3h-30d ahead). `publish_existing` takes an optional `idempotencyKey` and returns the one it used: a retry with the same key replays the original result in both modes. `from_file` and `publish_upload` do not take one, so a timed-out call to either is not safe to retry blindly: check `posts` `list` before publishing again. Images (JPEG/PNG, 8 MB) post to Instagram, Bluesky (1 MB), LinkedIn, Threads, Facebook, Pinterest and Telegram; YouTube and the other networks take video only. A `firstComment` (up to 1000 characters; required on comment networks, checked against the resolved target accounts) is posted as a comment on the new post of YouTube, Instagram, Bluesky, LinkedIn, Threads, Facebook and Telegram; the other networks skip it, a failed comment never fails the post (the account result carries a `warnings` code) and it cannot be pinned. `schedules_write` `update_slot_title` also edits the `firstComment` of a ready slot; it cannot be cleared, only replaced. |
| `personas` | `list`, `get`, `get_pipeline` | Personas: a name, the publishing accounts they group, an optional photo and an identity card. `list` returns each persona's name and id; `get` reads one in full; `get_pipeline` reads its pipeline graph. Create or change them with `personas_write`. |
| `personas_write` | `create`, `update`, `delete`, `set_pipeline` | `create` makes a persona from a name and the accounts it publishes to. `delete` previews first and needs the `confirmToken` of that preview to delete. `set_pipeline` replaces the persona's pipeline graph; items already in flight keep the version they started on. |
| `persona_media` | `get_card`, `render_prompt` | The identity card and the image prompts rendered from it (see "Identity card"). |
| `persona_bible` | `get` | Who the persona is: summary, backstory, audience, tone, values, catchphrases, what to avoid, content pillars and example hooks (see "Persona bible"). |
| `persona_bible_write` | `set` | Writes the persona bible (see "Persona bible"). The only action, so the call needs no `action` field. |
| `persona_memory` | `context`, `list` | Shared memory of a persona: learnings, decisions and notes every agent reads, plus `context`, a pack of the bible, the memories and recent posts with metrics to read before writing (see "Persona memory"). |
| `persona_memory_write` | `add`, `update`, `delete` | The writing half of persona memory: add a learning, change it, or delete it. |
| `accounts` | `list`, `get_persona_publishing`, `list_boards` | Social accounts and the accounts each persona publishes to. `list` returns the ids every publish asks for (`channelId` / `igUserId` / `providerAccountId` / `did`); `get_persona_publishing` reads which of them the persona publishes to; `list_boards` reads the Pinterest boards of an account. |
| `accounts_write` | `connect`, `disconnect`, `set_persona_publishing` | `connect` links an account, `disconnect` unlinks it, and `set_persona_publishing` chooses which of its accounts a persona publishes to. |
| `tool_config` | `get` | The saved research/stock tool configuration: which search tool (Tavily/Exa/own) and stock sources (Pexels/Pixabay/Coverr) the account has keys for. Keys are stored encrypted and are never returned in full: `get` shows presence and the last 4 characters only. |
| `tool_config_write` | `save` | Replaces the whole tool configuration set. The only action, so the call needs no `action` field. |
| `schedules` | `list`, `get_slot` | Future slots: `list` shows what is queued and when, `get_slot` reads one slot in full. Change them with `schedules_write`. |
| `schedules_write` | `cancel`, `update_slot_title`, `delete_slot`, `retry_slot`, `retry_dispatch`, `replace_media`, `resync_native` | `cancel` cancels a whole schedule: unpublished slots are removed, the published ones stay. `update_slot_title` edits the title, the description and the `firstComment` of one slot. `retry_slot` publishes a failed post again to the accounts that failed (its media is kept 7 days). `retry_dispatch` sets the wake-up of a post the site shows as not scheduled, so it publishes at its time. `replace_media` gives a failed or expired post a new upload and queues it again when its media is gone. `resync_native` removes the post scheduled on YouTube, Facebook or Fanvue and uploads it again with the current title, text and time, for an account the network refused to edit. |
| `posts` | `list`, `get` | Published and scheduled posts: `list` shows the recent ones, `get` reads one post's status, links and per-account publish results. |
| `insights` | `post_metrics`, `last_day`, `retention_curve` | How posts performed: `post_metrics` gives per-network snapshots at 3, 7 and 28 days, `last_day` the latest full day YouTube Analytics reports, and `retention_curve` a YouTube retention curve. |
| `scripts` | `list`, `get` | Video scripts between a prompt and a video: `list` shows them by status, `get` reads one in full with its `imagePrompt`. Write and review them with `scripts_write`. |
| `scripts_write` | `create`, `review`, `next`, `release` | A writer `create`s a draft for one persona (title, hook, body, the `scene`: outfit, style, pose, setting, lighting, framing, and 1-10 `sources`, each a URL with an `excerpt` copied word for word from the page) with the `promptVersionId` it followed; the server opens every source and refuses the draft when an excerpt is not on its page. The user approves or rejects it on the site; `review` can reject from any key but approves only with an API key in yolo mode (approving copies the persona's identity card into the script, so a later persona edit does not change what was approved). A video maker calls `next` to take the oldest approved script with its `imagePrompt`, and no other agent can take the same one; `release` gives a script back to the queue when it is the wrong one or the video cannot be made. |
| `experiments` | `results` | Compares your prompts inside each publishing account: every post scheduled with a `promptVersionId` records its prompt version. Compare any number of prompts by rotating them round-robin on one account (at least 10 posts each; 5 only lift a prompt out of insufficient); the clear/indicative thresholds are corrected for the number of prompts compared. Each result lists the views of its videos and publishFailures (failed/attempted) for that prompt version over the same period. |
| `prompts` | `list`, `get`, `versions`, `personas` | Reads prompts. `list` (optional `query` words and `source` own or community) and `get` return the account's own prompts (private ones included) and other users' public ones; unverified community prompts carry a notice, verified ones do not. `versions` only reads the account's own history: it lists a prompt's saved texts newest first (a short preview each, plus `currentVersion`; pass `version` to read one in full) and is owner-only. `personas` shows which of your personas use a prompt and which do not; a public prompt never shows who uses it. Write them with `prompts_write`. |
| `prompts_write` | `create`, `update`, `delete`, `restore`, `link_personas` | Writes the account's own prompts, private by default; only the owner can change one. `restore` makes an old version the current text by writing it as a new version (pass the `currentVersion` from `prompts` `versions` as `expectedCurrentVersion`; the title stays, and experiment results count the new version separately). `visibility` `public` makes a prompt readable by anyone (no review while the product is in beta), `private` keeps it to the account. `link_personas` replaces the set of personas that use a prompt with names or ids; an empty list unlinks every persona. |
| `pipeline_posts` | `list` | Pipeline posts: `list` reads the posts of one persona, or every persona the key can see. Move them with `pipeline_posts_write`. |
| `pipeline_posts_write` | `create`, `update_status`, `enqueue`, `claim`, `submit`, `reject` | `create` starts a post for a persona (title and description; `pinterestBoardId` when the persona publishes to Pinterest). `update_status` moves a post to a new status, attaching the script, the error or the finished video upload, and schedules it with `publishAt`. `enqueue` puts an item on the start node of the persona pipeline, `claim` takes the next item at a node, `submit` moves it forward and `reject` sends it back with a comment or fails it past the loop cap. A missing persona permission returns 403 and the post stays where it is. |

Actions that read a file from the disk (`publish_video` `from_file`, a local `imagePath` and a persona `avatarPath`) exist only on the stdio server: a path served over HTTP would resolve on the server's host. Over HTTP a video or an image goes through the signed upload of `publish_video`.

### Closed beta access

An account with an active access window can use every action. While it has none (never admitted, revoked, or an ended grant), the actions that publish or schedule (`publish_video`) fail with `BETA_ACCESS_REQUIRED`, and the error names the Discord invite; reading (posts, insights, experiments, personas, prompts) keeps working.

### Names instead of ids

`persona` and `accounts` accept a display name or an id. An id wins; otherwise the name must match **exactly** (case-insensitive, trimmed; never a prefix). No match is an error that says how to list the candidates. Several matches is **not** an error and not a guess: the result lists the candidates and says nothing was done, so you call again with the id. In `publish_video` (`publish_existing`), `accounts` omitted means the persona's bound publishing accounts.

### Persona bible

A persona can hold one **bible**: who the persona is, so every agent writes in the same voice. It is `{ "version": 1, "summary", "backstory", "audience", "tone", "notes", "values", "catchphrases", "avoid", "pillars", "exampleHooks" }`. Every field except `version` is optional; the five text fields take at most 2000 characters each and the five lists take 1 to 20 single-line items of at most 200 characters. The whole bible is at most 16384 bytes and an unknown key is rejected.

1. `persona_bible` `get` before you write a script, caption or prompt for the persona. It returns `{ bible, bibleUpdatedAt }`; `bible` is `null` when nobody wrote one yet.
2. `persona_bible` `set` with `bible` **replaces** the whole bible. Read it first, change only what the user asked for and send every field you want to keep. `null` (or a bible with only `version`) clears it.

A person edits the same bible, so an agent never drops a field it did not mean to change.

### Persona memory

Every agent that writes for a persona (and the person, in the web app) shares one memory per persona. A memory is one fact: `{ id, kind, content, source, pinned, createdAt, updatedAt }`, where `kind` is `learning` (what the results taught), `decision` (a choice the user made) or `note`, `content` is at most 1000 characters and `source` says who wrote it (for example `claude-code` or `sonnet-bot`; `agent` by default). A persona keeps at most 200 memories.

1. `persona_memory` `context` before you write a script, caption or prompt. It returns the persona name, its bible, the 30 newest memories (pinned first) and the 10 most recent posts with their views, likes and comments, so you follow what worked and do not repeat a topic. The posts and metrics are read live; nobody has to copy them into memory.
2. After a run, `persona_memory` `add` one memory per new thing you learned or the user decided. `list` first so you do not add a duplicate, and `update` the old memory instead.
3. `pinned: true` keeps a memory at the top of every context. `delete` removes stale ones.

The voice itself (tone, values, what to avoid) belongs in `persona_bible`, not in memory.

### Identity card

A persona can hold one **identity card**: the face and body traits that never change, plus a default clothing style. Store it once, then render a deterministic image prompt for any scene, so your image tool stops inventing the traits the prompt leaves open.

1. `personas` `update` with `identityCard` (`null` removes it). Write cards as version 3: `{ "version": 3, "identity": { "description": "..." }, "defaults": { "style": "business" } }`. `description` is one free text of at most 800 characters (line breaks are allowed) and the server uses it verbatim as the `Person` line of the rendered prompt: write the face, hair, eyes, skin and body traits you can see in the base photo, and never invent one. `defaults` is optional and names only a `style`: one of `casual`, `business`, `business_casual`, `formal`, `elegant`, `romantic`, `sensual`, `sporty`, `athleisure`, `streetwear`, `boho`, `minimalist`, `vintage`, `glamorous`, `edgy`, `cozy`, `beach`, `party`, `outdoor`. Every level is strict: an unknown key is a 400, and the whole card is at most 4096 bytes once stored (accented and non-Latin text takes more bytes). A stored version 1 or 2 card is still accepted, rendered and can be sent back: it carries `identity` (`face` and `body` traits, one line of at most 80 characters each) and `defaults` (`style` and the outfit slots `top`, `bottom`, `one_piece`, `outerwear`, `footwear`, `accessories`), and both versions stay documented by the contract. `personas` `create` takes the same field.
2. `persona_media` `render_prompt` with a `scene` (`style`, `outfit`, `pose`, `setting`, `lighting`, `framing`, `aspect`). It returns `{ prompt, suggestedDescription, cardVersion }`, where `cardVersion` is the version of the stored card (1, 2 or 3). The scene holds only what changes per photo: an `identity`, `face`, `body` or `version` key is rejected, and so are words about the person (hair, eyes, skin, build, height, beard, tattoo, smile, teeth, arms, legs, hips, waist, posture, jawline, cheekbones, chin, forehead, ears, ...) in `pose`, `setting` and the outfit slots; the harmless phrases `arms crossed`, `legs crossed`, `smiling`, `smile at the camera`, `high waist` and `high-waisted`, `hip bag`, `hip-length`, `hip-hop`, `arm warmers`, `leg warmers`, `ear muffs`, `hairpin`, `hair clip`, `hair tie`, `ear cuff`, `eye mask` (each in singular or plural), `-leg` trousers in one of the listed cuts (wide, straight, flared, tapered, bootcut, cropped, slim, skinny, relaxed, loose, carrot, barrel, balloon, peg, cigarette, baggy, boyfriend, mom, stovepipe), `hip-hugger`, `hip pocket`, `hip seam`, `hip-slung`, `hip yoke` and `hip belt` garments (each in singular or plural), `body of water`, `skintight`, `eyewear`, `eyeglasses` and `eyelet`, and, in `pose` and `setting`, `ginger tea`, `bald eagle`, `sheer curtains`, `transparent glass`, `hairpin turn`, `arm wrestling`, `leg day`, `sweet tooth`, `chair leg`, `leg room`, `table leg`, `bed leg`, `desk leg`, `sofa leg`, `arm day`, `leg press`, `leg curl` (with or without `machine`), `hair dryer`, `tooth fairy`, `eagle eye`, `eye candy`, `arm chair` and `arm rest` are allowed. `skinny` and `skinny-leg` are allowed in the outfit slots only: they are rejected in `pose` and `setting`. To change only the clothing, send a `style` and no outfit slots: the style replaces the card's default outfit for that photo and the prompt carries a safe description of it. A scene outfit without a style merges slot by slot over the default outfit (a one-piece replaces the default top and bottom, and the other way round); a scene outfit with a style stands alone and the style fills the unnamed garments. Never write a style word in `outfit`, `pose` or `setting`. `persona_media` `get_card` reads the stored card.
3. Make the image with **your own** image tool, using the persona's base photo as the reference and the returned `prompt` as the instruction. Always edit from the original base photo, never from a previous edit.
4. Use `suggestedDescription` as the caption or alt text of the photo when you publish it. It is built from the outfit, setting, lighting and framing only.

**This is advice, not enforcement.** The server stores the card and renders text. It generates no image and calls no image model, so nothing stops your image tool from ignoring the prompt, and the word list on the scene is best effort: a paraphrase gets through. The prompt text lives in one place, `apps/web/lib/persona-identity-prompt.ts`; read it there instead of copying it.

Content rules:

- The card describes a real person's physical traits. Fill it only with that person's consent. It is read only through `get_card`: it is never in `personas` `list`, and it is kept out of logs, telemetry and error messages.
- Outfit slots (`top`, `bottom`, `one_piece`, `outerwear`, `footwear`, `accessories`) take clothing only. `one_piece` cannot be combined with `top` or `bottom`.
- Nudity and sexualised or see-through clothing are not allowed in an outfit, and the server rejects the obvious words. It cannot police what your image tool makes from a prompt that passes: that is your responsibility, and more so when the face may belong to a real person.

### Measuring the size of `tools/list`

See "Measuring the `tools/list` payload" above. Run it to see the current size of the 23 tools.

### Breaking change: video generation and tokens are gone

Post Engineer no longer generates video and has no tokens. These tools and actions were removed with no replacement: `generate_video`, `video_tasks`, `cancel_video`, `voices`, `media`, `billing`, `check_script`, and the `persona_media` actions `list_faces`, `list_images`, `add_image`, `update_image` and `remove_image`. `publish_video` `publish_existing` no longer takes a `taskId`. Make the media with your own tool and publish it with `publish_video`.

### Breaking change: reading and writing are separate tools

Nine intents used to answer both reads and writes on one tool, so a client could not allow the read half without allowing the write half: `personas`, `persona_bible`, `persona_memory`, `accounts`, `tool_config`, `schedules`, `scripts`, `prompts` and `pipeline_posts` each became two tools, the bare name for reading and the `_write` twin for writing. The server now offers **13 read-only tools** and **10 that can change the account**. An action that moved answers `It moved: call <tool> with action <action>.` instead of failing quietly, so a saved prompt that still calls `personas` `create` is told where to go. `publish_video`, `posts`, `insights`, `experiments` and `persona_media` keep the surface they had.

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
| `list_prompts`, `get_prompt` | `prompts` `list`, `get` |
| `prompt_library` (every action) | `prompts` `versions`, `prompts_write` `create`, `update`, `delete`, `restore` |
| `validate_script`, `score_draft` | removed |
| `publish_video_direct`, `create_video_upload`, `complete_video_upload`, `publish_uploaded_video` | `publish_video` `from_file`, `create_upload`, `complete_upload`, `publish_upload` |

## Prompts

Prompts are served through MCP **tools** only: `prompts (action: list)` lists them
(slug/title) and `prompts (action: get)` returns one prompt's full text by
`slug`, with optional persona, account and topic run context. At startup the server
reads `GET /api/prompts` once and appends the catalog (capped) to the `prompts` tool
description; only trusted rows appear there (your own prompts and verified prompts —
unverified community prompts stay available through `prompts (action: list | get)`,
never as tool-description text). A failed fetch is logged and startup still succeeds. The list and the text are
fetched from the web API (`GET /api/prompts`, `GET /api/prompts/{slug}`),
so a prompt edit reaches every install without a package update. Prompts live
only in the database (`user_prompts`); there is no prompt text in git. Writes that
follow a prompt (`scripts (action: create)`, `publish_video (action: publish_existing)`)
require an explicit prompt decision: `promptVersionId` or `noPrompt: true`.
The server's initialize instructions point agents there for
topic-shaped requests. Until the agent lists or fetches a prompt, the results
of `personas (action: create)`, `personas (action: list)`, and `accounts (action: list)` end with a short next-step block pointing at
`prompts (action: list)`.

To add a prompt, create it on https://post-engineer.com/recipes or with
`prompts (action: create)`, and make it public to share it. The MCP
needs no change.

## Links

- Platform: https://post-engineer.com/
- API keys: https://post-engineer.com/recipes
- Prompts: https://post-engineer.com/recipes
