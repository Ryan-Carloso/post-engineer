# Web environment variables

Copy `.env.example` to `.env`, or let `pnpm dev:setup` (local) or `./setup.sh`
(self-host) write it. The descriptions live here, not in `.env.example`: Docker
Compose reads `KEY= # note` as the value `# note`.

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
| `STRIPE_SECRET_KEY` | Optional. Stripe secret key for billing. Local login does not need it. |
| `R2_ACCOUNT_ID` | Required for uploads to Cloudflare R2. The host is https://`<account>`.r2.cloudflarestorage.com unless R2_ENDPOINT is set. pnpm dev:setup writes local. |
| `R2_ACCESS_KEY_ID` | Required for media uploads. R2 or local S3 access key. Local setup writes the dev storage user. |
| `R2_SECRET_ACCESS_KEY` | Required for media uploads. R2 or local S3 secret key. Local setup writes the dev storage password. |
| `R2_ENDPOINT` | Optional. Replaces the Cloudflare R2 host. The bucket URL is this endpoint plus the bucket name. Local storage (SeaweedFS) is http://127.0.0.1:9000. |
| `TOKEN_ENCRYPTION_KEY` | Required. AES-256 key, 32 bytes encoded as base64. pnpm dev:setup generates one. |
| `NEXT_PUBLIC_APP_URL` | Required. Public origin of this app. Local setup writes http://localhost:3434. |
| `MCP_RESOURCE` | Required. OAuth resource identifier for the MCP server. Local setup writes http://localhost:3434/mcp. |
| `REQUIRED_MCP_VERSION` | Required. MAJOR.MINOR.PATCH of post-engineer-mcp this server accepts. pnpm dev:setup copies apps/mcp/package.json. |
| `SELF_HOSTED` | Optional. true removes the closed-beta gate and the monthly post limit. pnpm dev:setup sets true. Leave unset on the hosted product. |
| `NEXT_PUBLIC_PASSWORD_LOGIN` | Optional. true shows email and password login. pnpm dev:setup sets true. Leave unset on the hosted product. |
| `NEXT_PUBLIC_AUTH_RELAY_URL` | Optional. localhost now returns to itself after Google or GitHub sign-in. If your Supabase project does not allow the localhost callback, set `https://post-engineer.com/auth/callback` to relay through the hosted site, as before. |
| `SCHEDULER_ENABLED` | Optional. true or false. When unset, the scheduler runs only when NODE_ENV is production. |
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
| `NEXT_PUBLIC_POSTHOG_KEY` | Optional. Browser PostHog project key. Telemetry stays off when this is empty. |
| `NEXT_PUBLIC_POSTHOG_HOST` | Optional. PostHog ingest host, for example https://eu.i.posthog.com. |
| `POSTHOG_API_KEY` | Optional. Server PostHog key. Falls back to NEXT_PUBLIC_POSTHOG_KEY when unset. |
| `NEXT_PUBLIC_POSTHOG_SEND_IN_DEVELOPMENT` | Optional. Set to `1` to send PostHog events during local `next dev`. Defaults to off. |
| `MCP_OAUTH_PRIVATE_KEY_PEM` | Required for MCP OAuth. P-256 PKCS8 PEM with newlines written as \n. pnpm dev:setup generates one. |
| `E2E_TEST_EMAIL` | Optional. Cypress-only local user email. pnpm dev:web does not read it. |
| `E2E_TEST_PASSWORD` | Optional. Cypress-only local user password. pnpm dev:web does not read it. |
| `RESEND_API_KEY` | Optional. Resend API key for owner failure email. Mail stays off when this is empty. |
| `ACCOUNT_BREAK_FROM` | Optional. From address for that owner email. Used with RESEND_API_KEY. |
