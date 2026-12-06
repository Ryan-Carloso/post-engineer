# Self-hosting Post Engineer

This guide covers running Post Engineer on your own infrastructure (a VPS or
any host you control) with Docker for the MCP server. It replaces any
machine-specific deploy scripts: everything here uses placeholders you replace
with your own values.

The web app includes the publish scheduler, which runs inside the Node process.
Run the web app as a long-lived process (a container or a Node service), not on
a serverless platform: a function has no process to keep ticking, and long
provider uploads can exceed a function's wall-clock limit.

## Architecture on one host

```text
                    ┌──────────────────────────────┐
Internet ──HTTPS──▶ │ Caddy (reverse proxy, :443)  │
                    └──┬───────────────────────┬───┘
                       │                       │
          ┌────────────▼──┐            ┌───────▼─────────────┐
          │ apps/web      │            │ apps/mcp (optional) │
          │ (Next.js)     │            │ remote MCP, :8081   │
          └───────────────┘            └─────────────────────┘
```

The web app can run as a Node process behind the same proxy; the web app
process also runs the publish scheduler, so it must stay alive.

## 1. Prerequisites on the host

- Docker Engine + the Compose plugin
- Node.js 20+ and pnpm 10 (only needed if you build/run the web app on this host)
- A domain pointing at the host (used as `APP_DOMAIN` below)
- A Supabase Postgres: hosted at supabase.com, or self-hosted (see
  [Supabase self-hosting docs](https://supabase.com/docs/guides/self-hosting))

## 2. Environment setup

On the host, create the env file documented in the
[README](../README.md#3-create-the-env-file-never-commit-it):

- `apps/web/.env`

Generate fresh secrets on the host — never copy them from another machine:

```bash
openssl rand -base64 32  # TOKEN_ENCRYPTION_KEY
```

Provision the database schema in your Supabase project: apply every file
in `supabase/migrations/` in numeric order. The full migration list —
what each file does, its prerequisites and its one-time setup steps
(some live in the file headers, e.g. the `app.cron_base_url` /
`app.cron_secret` database settings in 004 — superseded by 027, which
removes the pg_cron wiring and adds the in-app scheduler lease — and the
`select public.schedule_post_metrics();` step in 025, no longer needed
since 027) — lives in the
[Supabase migrations README](../supabase/README.md); this guide does not
duplicate it.

Apply them from the repo root with the Supabase CLI:

```bash
supabase db push --db-url "<connection-string>"
```

or paste each file into the Supabase Dashboard > SQL Editor and run it,
lowest number first. When the project adds new migrations they arrive as
new numbered files; you only need to run the ones newer than what you
already applied. All files are idempotent, so re-running the whole
sequence is safe.

## 3. Reverse proxy with Caddy (example)

Replace `APP_DOMAIN` with your domain. This example terminates TLS
automatically and forwards to the web app:

```caddy
APP_DOMAIN {
    # Edge body cap: Caddy streams request bodies with no default limit.
    # 6GB covers the largest provider upload (LinkedIn, 5GB) plus multipart
    # overhead; the web routes enforce tighter per-route caps themselves.
    request_body {
        max_size 6GB
    }

    # Web dashboard (Next.js) and its in-process publish scheduler.
    reverse_proxy 127.0.0.1:3434

    # Remote MCP (optional, see below) — the MCP server itself stays on
    # localhost (127.0.0.1:8081); Caddy is the only public entry point.
    # The public route is https://post-engineer.com/mcp on the hosted
    # platform; on a self-hosted install it is https://APP_DOMAIN/mcp.
    handle /mcp* {
        reverse_proxy 127.0.0.1:8081
    }
}
```

### Remote MCP HTTP service (optional)

The remote MCP endpoint (`https://post-engineer.com/mcp` hosted;
`https://APP_DOMAIN/mcp` self-hosted) serves the JSON-only tools over
Streamable HTTP behind the same Caddy proxy. It is a separate compose
service (`apps/mcp/docker-compose.yml`, container
`post-engineer-mcp`), publishing only `127.0.0.1:8081` on the host:
the MCP process binds all interfaces inside its container with
`--allow-remote`, and every request must present an OAuth Bearer token
(`mcp:tools` scope) verified against the web's JWKS — `MCP_OAUTH_ISSUER`
and `MCP_RESOURCE` are required (compose refuses to start without
them), and the server refuses a non-loopback bind without OAuth.

```bash
cd apps/mcp
MCP_OAUTH_ISSUER=https://APP_DOMAIN \
MCP_RESOURCE=https://APP_DOMAIN/mcp \
  docker compose up -d --build
curl http://127.0.0.1:8081/health   # {"ok":true}, unauthenticated probe
```

Point remote clients (including ChatGPT) at `https://APP_DOMAIN/mcp`
after adding the `/mcp*` Caddy handle above. The stdio npm package is
unaffected.

> **Note on `NEXT_PUBLIC_*` vars:** Next.js inlines `NEXT_PUBLIC_*`
> variables (e.g. `NEXT_PUBLIC_POSTHOG_KEY`) **at build time**. Setting
> them only at runtime has no effect — set them in `.env` and rebuild the
> web app (`pnpm build` / rebuild the container), otherwise the affected
> UI elements are silently absent.

### Rate-limit IP resolution

The web app's rate limiter buckets clients by IP. Off Vercel, the
`x-vercel-forwarded-for` header is ignored automatically (it is only
trusted when `VERCEL=1`, set by the Vercel platform), and the limiter
reads the **last** entry of `X-Forwarded-For`. Make sure your reverse
proxy **overwrites** (not appends to) `X-Forwarded-For` with the real
client IP — with Caddy this is the default. If the proxy instead appends,
all clients collapse into the proxy's IP bucket and the limiter will
block legitimate traffic. The remote MCP pre-auth limiter uses that
same last-hop rule (then `X-Real-IP`, then the socket). Behind the
Caddy example above, the socket address is the Docker gateway for
every client, so a missing forwarded header collapses the MCP limit
into one shared bucket.

Security notes:

- Keep the MCP port bound to localhost and expose it only through the proxy.
- Restrict SSH, keep the host patched, and put the database behind a firewall
  or private network.

## Cloudflare R2

Signed direct uploads (`publish_video` `create_upload`, and the web
composer) and the media that Instagram, Threads and Facebook fetch live in
an R2 bucket named `videos`.

1. Create the bucket `videos` and an R2 API token with object read and
   write access to it.
2. Set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` in
   `apps/web/.env`. Without them the upload endpoints answer
   `503 STORAGE_NOT_CONFIGURED`.
3. Add this CORS policy to the bucket, so the browser composer can `PUT`
   to the presigned URL:

   ```json
   [
     {
       "AllowedOrigins": ["*"],
       "AllowedMethods": ["PUT"],
       "AllowedHeaders": ["content-type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

4. Do not add a lifecycle rule that expires `{userId}/direct-uploads/`
   objects: a scheduled post keeps its upload until it publishes.

The same bucket also holds persona photos (`personas/…`) and scheduled
images (`uploads/…`); the app writes them with the same credentials, and
they need no CORS rule. Objects created before the move are still in
Supabase Storage until you run `node apps/web/scripts/migrate-storage-to-r2.mjs`
(see [supabase/README.md](../supabase/README.md#media-storage-cloudflare-r2)).

A video upload is capped at 200 MB and an image at 8 MB. The `PUT` must
send a `Content-Type` header equal to the `contentType` declared at
`create_upload`.

## 4. Backups

Back up regularly:

- **Postgres** — Supabase hosted projects include point-in-time recovery;
  for self-hosted Postgres, schedule `pg_dump` (daily at minimum) and store
  dumps off-host.
- **Persona photos and image libraries** — in the R2 `videos` bucket under
  `personas/{userId}/{personaId}/…` (older objects may still be in the Supabase
  `personas` bucket). Back it up together
  with Postgres: the rows store the *path*, so a bucket restored under a
  different layout loses its files. The `personas_storage_own_all` policy only
  reads the FIRST path segment (`foldername(name)[1] = auth.uid()`) — keep it
  that way, or the objects written before the per-persona folders become
  unreachable for their owner. See `supabase/README.md` for the full layout.
- **The R2 `videos` bucket** (and any Supabase `uploads` objects not migrated
  yet) — the media awaiting a scheduled publish. Rows point at the object path;
  back up the bucket with Postgres.
- **Env file** (`apps/web/.env`) — keep an encrypted copy somewhere safe; it
  contains the key needed to decrypt OAuth tokens (`TOKEN_ENCRYPTION_KEY`).

## 5. Updating

1. `git pull` the latest `main`.
2. Check the release notes for schema changes and apply them to your database.
3. Rebuild and restart, exporting the build metadata first so
   `GET /api/version` identifies the live build (the web takes these vars as
   Docker build args):
   `VERSION=<major.minor>.<pr> PR_NUMBER=<pr> BUILD=<pr> COMMIT=$(git rev-parse HEAD)`
   before `docker compose up -d --build`.
   The web container also requires `REQUIRED_MCP_VERSION` (its compose file
   refuses to start without it): the one `post-engineer-mcp` version your
   web accepts. Set it to the version your agents run; any other MCP version
   gets 426 `MCP_VERSION_MISMATCH` (see `apps/web/lib/mcp-version-gate.ts`).
4. Check the release notes for breaking config changes (new required env vars
   are documented in `.env.example`).

## 6. Watching the scheduler

`GET /api/version` reports `schedulerEnabled`; production turns the scheduler
on by default (`NODE_ENV=production`), and `SCHEDULER_ENABLED=false` turns it
off. The scheduler logs each job at startup and every publish tick to the web
process logs; a publish failure also goes to the optional Discord webhook and
the owner email.
