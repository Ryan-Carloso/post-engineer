# Web environment variables

Copy `.env.example` to `.env`, or let `pnpm dev:setup` write it. The
descriptions live here, not in `.env.example`.

Per-network OAuth variables are optional as a set: a network whose client
id/secret are unset shows as not configured in the accounts UI (connect
disabled with a visible reason) instead of erroring, in hosted and
self-hosted alike. Set both variables (plus the redirect URI) to enable it.

| Variable | Notes |
| --- | --- |
| `GOOGLE_CLIENT_ID` | Per network: YouTube. Required to publish there. Google OAuth client id. |
| `GOOGLE_CLIENT_SECRET` | Per network: YouTube. Required to publish there. Google OAuth client secret. |
| `API_KEY` | Optional. Kept so older local files still match this list. The web app does not read API_KEY. |
| `GOOGLE_REDIRECT_URI` | Per network: YouTube. Production OAuth callback URL. |
| `GOOGLE_REDIRECT_URI_LOCAL` | Per network: YouTube. Local OAuth callback URL. |
| `INSTAGRAM_CLIENT_ID` | Per network: Instagram. Required to publish there. OAuth client id. |
| `INSTAGRAM_CLIENT_SECRET` | Per network: Instagram. Required to publish there. OAuth client secret. |
| `INSTAGRAM_REDIRECT_URI` | Per network: Instagram. Production OAuth callback URL. |
| `INSTAGRAM_REDIRECT_URI_LOCAL` | Per network: Instagram. Local OAuth callback URL. |
| `NEXT_PUBLIC_SUPABASE_URL` | Required. Supabase API URL. pnpm dev:setup writes http://127.0.0.1:54321. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Required. Supabase anon key. It is public in the browser. Local setup writes the local stack key. |
| `SUPABASE_SERVICE_ROLE_KEY` | Required. Supabase service role key. Server only. Never expose it to the browser. |
| `R2_ACCOUNT_ID` | Required for uploads to Cloudflare R2. The host is https://`<account>`.r2.cloudflarestorage.com unless R2_ENDPOINT is set. Also read at build time, so that the image optimizer may resize persona photos. pnpm dev:setup writes local. |
| `R2_ACCESS_KEY_ID` | Required for media uploads. R2 or local S3 access key. Local setup writes the dev storage user. |
| `R2_SECRET_ACCESS_KEY` | Required for media uploads. R2 or local S3 secret key. Local setup writes the dev storage password. |
| `R2_ENDPOINT` | Optional. Replaces the Cloudflare R2 host. The bucket URL is this endpoint plus the bucket name. Local storage (SeaweedFS) is http://127.0.0.1:9000. |
| `TOKEN_ENCRYPTION_KEY` | Required. AES-256 key, 32 bytes encoded as base64. pnpm dev:setup generates one. |
| `NEXT_PUBLIC_APP_URL` | Required. Public origin of this app. Local setup writes http://localhost:3434. |
| `MCP_RESOURCE` | Required. OAuth resource identifier for the MCP server. Local setup writes http://localhost:3434/mcp. |
| `MUSE_CHALLENGE_TOKEN` | Optional. Token the Muse Connector Platform fetches from /.well-known/muse-challenge/<token>. Unset answers 404, which is correct for every deployment that is not being verified. |
| `OPENAI_APPS_CHALLENGE` | Optional. Token the OpenAI app directory fetches from /.well-known/openai-apps-challenge. Unset answers 404. |
| `SELF_HOSTED` | Optional. true removes the closed-beta gate and the monthly post limit. pnpm dev:setup sets true. Leave unset on the hosted product. The static pages read this flag and whether each network's `*_CLIENT_ID` and `*_CLIENT_SECRET` are set at build time, so rebuild after changing any of them. |
| `NEXT_PUBLIC_AUTH_RELAY_URL` | Optional. localhost now returns to itself after Google or GitHub sign-in. If your Supabase project does not allow the localhost callback, set `https://post-engineer.com/auth/callback` to relay through the hosted site, as before. |
| `SCHEDULER_ENABLED` | Optional. true or false. When unset, the scheduler runs only when NODE_ENV is production. |
| `TRUSTED_PROXY_HOPS` | Optional. Number of trusted reverse-proxy hops in front of the app, as a non-negative integer (a malformed value refuses to boot). Forwarded headers (`X-Forwarded-For`, `X-Real-IP`) are read only when this is set above 0: the client address is the entry that many hops from the right of `X-Forwarded-For`, used only when it is a valid IP address, otherwise one shared bucket. Leave unset when no proxy is in front of the app — the headers are client-controlled then, so unauthenticated rate limits share one bucket. Ignored on Vercel, which sets the client address itself. |
| `LINKEDIN_CLIENT_ID` | Per network: LinkedIn. Required to publish there. |
| `LINKEDIN_CLIENT_SECRET` | Per network: LinkedIn. Required to publish there. |
| `LINKEDIN_REDIRECT_URI` | Per network: LinkedIn. Production OAuth callback URL. |
| `LINKEDIN_REDIRECT_URI_LOCAL` | Per network: LinkedIn. Local OAuth callback URL. |
| `THREADS_CLIENT_ID` | Per network: Threads. Required to publish there. |
| `THREADS_CLIENT_SECRET` | Per network: Threads. Required to publish there. |
| `THREADS_REDIRECT_URI` | Per network: Threads. Production OAuth callback URL. |
| `THREADS_REDIRECT_URI_LOCAL` | Per network: Threads. Local OAuth callback URL. |
| `FACEBOOK_CLIENT_ID` | Per network: Facebook. Required to publish there. |
| `FACEBOOK_CLIENT_SECRET` | Per network: Facebook. Required to publish there. |
| `FACEBOOK_REDIRECT_URI` | Per network: Facebook. Production OAuth callback URL. |
| `FACEBOOK_REDIRECT_URI_LOCAL` | Per network: Facebook. Local OAuth callback URL. |
| `PINTEREST_CLIENT_ID` | Per network: Pinterest. Required to publish there. |
| `PINTEREST_CLIENT_SECRET` | Per network: Pinterest. Required to publish there. |
| `PINTEREST_REDIRECT_URI` | Per network: Pinterest. Production OAuth callback URL. |
| `PINTEREST_REDIRECT_URI_LOCAL` | Per network: Pinterest. Local OAuth callback URL. |
| `FANVUE_CLIENT_ID` | Per network: Fanvue. Required to publish there. |
| `FANVUE_CLIENT_SECRET` | Per network: Fanvue. Required to publish there. |
| `FANVUE_REDIRECT_URI` | Per network: Fanvue. Production OAuth callback URL. |
| `FANVUE_REDIRECT_URI_LOCAL` | Per network: Fanvue. Local OAuth callback URL. |
| `KICK_CLIENT_ID` | Per network: Kick. Required to go live there. |
| `KICK_CLIENT_SECRET` | Per network: Kick. Required to go live there. |
| `KICK_REDIRECT_URI` | Per network: Kick. Production OAuth callback URL. |
| `KICK_REDIRECT_URI_LOCAL` | Per network: Kick. Local OAuth callback URL. |
| `WHOP_CLIENT_ID` | Whop thin layer: OAuth app client id for Connect Whop. Required to connect a Whop business. |
| `WHOP_CLIENT_SECRET` | Whop thin layer: OAuth app client secret. Required to connect a Whop business. |
| `WHOP_WEBHOOK_SECRET` | Whop thin layer: webhook signing secret (ws_...) for sale events. Required to receive revenue webhooks. |
| `TUMBLR_CLIENT_ID` | Per network: Tumblr. Required to connect a blog. |
| `TUMBLR_CLIENT_SECRET` | Per network: Tumblr. Required to connect a blog. |
| `TUMBLR_REDIRECT_URI` | Per network: Tumblr. Production OAuth callback URL. |
| `TUMBLR_REDIRECT_URI_LOCAL` | Per network: Tumblr. Local OAuth callback URL. |
| `BLOGGER_CLIENT_ID` | Per network: Blogger. Optional; required to connect Blogger blogs. Google OAuth client id (same Google Cloud project may also host the YouTube client). |
| `BLOGGER_CLIENT_SECRET` | Per network: Blogger. Google OAuth client secret. |
| `BLOGGER_REDIRECT_URI` | Per network: Blogger. Production OAuth callback URL (`/api/blogger-connect/callback`). |
| `BLOGGER_REDIRECT_URI_LOCAL` | Per network: Blogger. Local OAuth callback URL (`/api/blogger-connect/callback`). |
| `MASTODON_REDIRECT_URI_LOCAL` | Per network: Mastodon. Local OAuth callback URL for posting. |
| `MASTODON_REDIRECT_URI` | Per network: Mastodon. Production OAuth callback URL for posting. |
| `NEXT_PUBLIC_POSTHOG_KEY` | Optional. Browser PostHog project key. Telemetry stays off when this is empty. |
| `NEXT_PUBLIC_POSTHOG_HOST` | Optional. PostHog ingest host, for example https://eu.i.posthog.com. |
| `POSTHOG_API_KEY` | Optional. Server PostHog key. Falls back to NEXT_PUBLIC_POSTHOG_KEY when unset. |
| `NEXT_PUBLIC_POSTHOG_SEND_IN_DEVELOPMENT` | Optional. Set to `1` to send PostHog events during local `next dev`. Defaults to off. |
| `MCP_OAUTH_PRIVATE_KEY_PEM` | Required for MCP OAuth. P-256 PKCS8 PEM with newlines written as \n. pnpm dev:setup generates one. |
| `E2E_TEST_EMAIL` | Optional. Cypress-only local user email. pnpm dev:web does not read it. |
| `E2E_TEST_PASSWORD` | Optional. Cypress-only local user password. pnpm dev:web does not read it. |
| `E2E_FAKE_NETWORKS` | Cypress only. `1` sends the native YouTube, Graph and Fanvue clients to the fake network server. Ignored unless `NODE_ENV` is anything but `production`. |
| `E2E_FAKE_NETWORKS_PORT` | Cypress only. Port of that fake network server. Defaults to 3457. |
| `RESEND_API_KEY` | Optional. Resend API key for owner failure email. Mail stays off when this is empty. |
| `ACCOUNT_BREAK_FROM` | Optional. From address for that owner email. Used with RESEND_API_KEY. |
| `THREESPEAK_EMBED_API_KEY` | Required for 3Speak uploads. API key for the 3Speak embed upload service (`embed2.3speak.tv`). Connecting a Hive account validates the posting key on chain and does not need it. |
| `THREESPEAK_EMBED_API_URL` | Optional. Base URL (https) of the 3Speak embed upload service. Defaults to https://embed2.3speak.tv. Videos are sent only to this host or to a host of `3speak.tv`. |

## Blogger OAuth and API quota

Blogger uses Google OAuth 2.0 with the single scope
`https://www.googleapis.com/auth/blogger`. That scope is classified by Google
as **sensitive**, so the Google Cloud OAuth consent screen must be configured
for it and the app must pass Google OAuth verification before external users
can grant access; while the app is in testing or pending verification, only
users added as test users on the project can connect a blog. Without verified
publishing status Google accounts also see the "unverified app" warning.

The Blogger API v3 is enabled per Google Cloud project and is subject to
Google's daily quota on API calls (blog list, blog lookup and `posts.insert`
each consume quota). A project at its daily quota gets 403 quota responses,
which Post Engineer treats as a provider quota/retry condition rather than a
credential failure. Request quota increases in the Google Cloud console before
onboarding many blogs; raising the quota has a cost according to Google's
Blogger API pricing.

## Native scheduling E2E (fake networks)

`cypress/e2e/native-schedule.cy.ts` proves what post-engineer sends to YouTube, Facebook and Fanvue when a post scheduled natively on the network is edited or deleted:

- editing the time or text calls YouTube `videos.update`, Graph `POST /{id}` and Fanvue `PATCH /posts/{uuid}` with the new data;
- deleting the post calls `videos.delete`, Graph `DELETE /{id}` and Fanvue `DELETE /posts/{uuid}` before the row disappears, and a refused delete keeps the post and shows the refusal;
- a Facebook edit the network refuses marks the account out of sync, and the "Cancel on Facebook and schedule again" button then deletes the item on the network and queues the upload again;
- an edit inside the two-minute freeze answers 409 and makes no network call.

It proves the app issues the right edit and delete HTTP requests against the API contract we implement. It does not prove that the real networks accept them.

Two seams make the run possible, both inert in production:

- `lib/native/base-urls.ts` returns the real API hosts unless `E2E_FAKE_NETWORKS=1` and `NODE_ENV` is not `production`, and then returns `http://127.0.0.1:<E2E_FAKE_NETWORKS_PORT>`. The `cypress` CI job therefore starts `next start` with `NODE_ENV=test` and the flag set. It also sets `SCHEDULER_ENABLED=false`, because the Next build folds `process.env.NODE_ENV` at build time, so only that flag reliably keeps the interval scheduler from claiming a slot mid-run. With the flag on, `lib/native/token-lookup.ts` reads the account token from `social_accounts` instead of asking Google for one.
- `cypress/support/fake-network/` is a real HTTP server in the Cypress node process: it implements the endpoints the three adapters call, records every request (method, path, query, body, authorization presence) and lets the spec script a refusal through `cy.task('fakeNetwork:failNext')`.

`cypress/supabase/seed-native.mjs` runs through `cy.task('native:seed')` and refuses a non-local Supabase URL. It upserts a persona, a schedule, one social account per native network with tokens encrypted by `lib/token-crypto`, and one `ready` slot per scenario whose `publish_outcomes` already carry `native` state and the access check as their `nextEventAt`.

The access-lapse case fires the real handler: `cy.task('native:fire')` signs `{ key: 'slot:<id>', at, version }` with `WAKEUP_SIGNING_SECRET` and posts it to `/api/internal/publish-slot`, the way the Worker does, and `cy.task('native:access')` moves the E2E profile's `access_until` (it only patches a local Supabase stack). The app therefore needs `WAKEUP_URL`, `WAKEUP_API_TOKEN` and `WAKEUP_SIGNING_SECRET` set, with `PUBLISH_DISPATCH` left at `interval` so the scheduler stays off.

Nothing here substitutes for a real-network run. Proving that the networks accept the same requests needs, per network:

- YouTube: a Google OAuth test channel, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and a refresh token carrying the `https://www.googleapis.com/auth/youtube.force-ssl` scope.
- Facebook: a test Page with a page access token, and Meta approval for scheduled publishing, inside the 10 minute to 6 month window.
- Fanvue: a test creator account with an OAuth token.

To run it locally, start the app and Cypress with `E2E_FAKE_NETWORKS=1`, `E2E_FAKE_NETWORKS_PORT=3457` and `NODE_ENV=test`, or with `SCHEDULER_ENABLED=false` and a `next dev`, which is not production either. The spec refuses to start when the flag is missing, so a run can never fall back to the real network hosts.

Until those test accounts exist, this spec asserts our request shape only, never a real publish.
