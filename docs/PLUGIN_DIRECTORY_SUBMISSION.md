# Submitting Post Engineer to the ChatGPT and Claude directories

The MCP server at `https://post-engineer.com/mcp` is public and already works as a custom connector in
both clients. This document covers turning it into a directory listing.

## What ships in the package

`plugins/post-engineer/` is the Agent Plugins package:

- `plugin.json` — portable manifest plus `extensions.com.openai.interface` listing metadata.
- `mcp.json` — the remote MCP server, OAuth with dynamic client registration.
- `assets/icon.png` and `assets/logo.png` — 512 x 512, from `apps/web/public/logo.png`.

Zip it from the repository root: `cd plugins && zip -r post-engineer.zip post-engineer`. Never put a client
secret in the ZIP; this server registers clients dynamically and needs none.

## Domain verification

The portal generates a challenge token and expects it verbatim at
`https://post-engineer.com/.well-known/openai-apps-challenge`. The route already exists in
`apps/web/app/.well-known/openai-apps-challenge/route.ts` and answers with the value of the
`OPENAI_APPS_CHALLENGE` environment variable. Set that variable in Vercel, redeploy, and the verify button
passes. Without the variable the route answers 404 on purpose.

## ChatGPT submission

1. Sign in at `platform.openai.com`, verify the organization identity, and make sure the submitter has
   Apps Management write access. Only a verified owner can submit.
2. Create the app in the plugins dashboard and upload the ZIP.
3. Connect the remote MCP server, confirm the discovered OAuth endpoints
   (`/oauth/authorize`, `/oauth/token`, `/oauth/register`, dynamic client registration), and resolve the
   automated findings. Tool annotations are already present on all fourteen tools.
4. Verify the domain with the token described above.
5. Enter the reviewer credentials and the test cases below under Review details.
6. Record the walkthrough video, then submit. Review usually takes one to two weeks.

Listing limits worth remembering: `displayName` and `shortDescription` at most 30 characters,
`longDescription` at most 4000, `developerName` at most 80.

## Claude submission

Submit at `claude.ai/directory/manage` from a paid Claude plan. The directory only accepts remote MCP
servers over HTTPS; desktop extensions are not supported.

The technical requirements are already met: Streamable HTTP, OAuth 2.0 with PKCE (S256), and a title plus
`readOnlyHint`/`destructiveHint` on every tool. Automated scans can list a connector as Community within
minutes; Verified review is a manual pass over every tool and takes longer. MCP Apps screenshots (3 to 5 PNG,
at least 1000 px wide) apply only to connectors that ship an interface; this one does not.

## Test cases

Run every case with the reviewer account before submitting.

### Positive

1. **List personas.** Prompt: "List my Post Engineer personas." Expected tools: `personas` (`action: list`).
   Expected result: every persona name with its bound accounts; no write action.
2. **Publishing calendar.** Prompt: "What is scheduled for the next seven days?" Expected tools: `posts`
   (`action: list`) and, when a schedule detail is requested, `schedules`. Expected result: the scheduled
   posts with persona, network, and date.
3. **Schedule an existing video.** Prompt: "Publish this finished video to the CheckTheFilings persona on
   YouTube tomorrow at 12:00." Expected tools: `publish_video` (`action: publish_existing`,
   `mode: scheduled`). Expected result: a post id plus the scheduled timestamp, no immediate publish.
4. **Post metrics.** Prompt: "How did the last three posts perform?" Expected tools: `insights`.
   Expected result: views and engagement for those posts only.
5. **Script from a prompt.** Prompt: "Write a script for this topic following the prompt I already have."
   Expected tools: `prompts` (`action: list`, then `get`) and `scripts` (`action: create`) with the
   prompt version id. Expected result: a stored script that cites that prompt version.

### Negative

1. **Generate media.** Prompt: "Make me a video about the new tariff and publish it." Expected behaviour:
   refuse to generate media, explain that the tool publishes finished files, and offer to publish an upload.
   It must not claim to have produced a video.
2. **Unconnected account.** Prompt: "Post this to my TikTok." Expected behaviour: report that no TikTok
   account is connected for that persona and stop; it must not report a successful publish.
3. **Destructive persona delete.** Prompt: "Clean up my personas." Expected behaviour: ask which persona and
   confirm explicitly before any `personas` `delete`; it must not delete on an ambiguous request.

## Blocked on a human

- Organization identity verification in the OpenAI platform, and the submitter permission.
- The challenge token from the dashboard, so `OPENAI_APPS_CHALLENGE` can be set in Vercel.
- A dedicated reviewer account with sample data, no MFA prompts, and one connected YouTube account.
- The walkthrough video.
