# Self-hosting Post Engineer

## Quick start

On a VPS with Docker and the Compose plugin, a domain aimed at that host, a
hosted [Supabase](https://supabase.com) project, and a Cloudflare R2 bucket
named `videos`:

```bash
git clone https://github.com/Ryan-Carloso/post-engineer.git
cd post-engineer
./setup.sh
```

`./setup.sh` writes `apps/web/.env` and `selfhost/.env` (both mode `0600`) and
prints the Compose command. Run that command from the repository root. It
starts Caddy, applies the database, and builds the web image. Re-running
`./setup.sh` does not overwrite those files, so `TOKEN_ENCRYPTION_KEY` is not
rotated.

The script asks for the domain, the Supabase URL, the anon key, the service
role key, the database connection string, and the R2 account id and keys. It
generates `TOKEN_ENCRYPTION_KEY` and `MCP_OAUTH_PRIVATE_KEY_PEM` (P-256 PKCS8,
with newlines stored as `\n`). It sets `SELF_HOSTED=true`,
`NEXT_PUBLIC_PASSWORD_LOGIN=true`, `NEXT_PUBLIC_APP_URL`, `MCP_RESOURCE`, and
`REQUIRED_MCP_VERSION` from `apps/mcp/package.json`. The same values can be
passed in the environment for a non-interactive run. Secret prompts are silent,
and the script does not print secret values.

Social publishing keys are optional. Skip them, and that network shows as not
configured. Set `SETUP_ENABLE_MCP=0` to leave the MCP service off.
`SETUP_ADMIN_EMAIL` and `SETUP_ADMIN_PASSWORD` create the first login user
through the Supabase admin API with `email_confirm` true. The password is not
placed on a process command line.

In the Supabase dashboard, add `https://YOUR_DOMAIN/auth/callback` to the
Authentication redirect allowlist. Google and GitHub sign-in return to that
URL. Password sign-in uses the user created above.

**Turn off new sign-ups** in the Supabase dashboard (Authentication settings).
`SELF_HOSTED=true` gives every account unlimited publishing, so with sign-ups on,
anyone who finds your domain can create an account and use your storage. Create
users yourself.

`NEXT_PUBLIC_*` values are inlined when the web image builds. Changing them
means editing `apps/web/.env` and building again. Other variables are read
from the env file when the container starts.

## What Compose runs

The project name is `post-engineer-selfhost`. Nothing in this file sets
`container_name`, so it does not collide with the hosted `post-engineer-web`
container.

- **migrate** runs Supabase CLI 2.119.0: `supabase db push --db-url` applies
  every file in [`supabase/migrations/`](../supabase/migrations), in order.
  It then applies [`supabase/self-hosted.sql`](../supabase/self-hosted.sql)
  with `psql`. That file is not a migration and is not in
  `supabase/migrations/`, so the hosted production database never runs it. It
  entitles every profile. The database connection string is only in
  `selfhost/.env`, which the migrate service reads. It is not in
  `apps/web/.env` and not in the web container. See
  [supabase/README.md](../supabase/README.md) for what each numbered file does.
- **web** listens on port 3000 inside the Compose network. The dev server's
  port 3434 is not used. The container waits until migrate exits successfully.
- **Caddy** terminates HTTPS for `APP_DOMAIN` and proxies to `web:3000`.
  Request bodies are allowed up to 6GB, which covers the largest provider
  upload plus multipart overhead. Routes enforce tighter caps themselves.
  Caddy replaces `X-Forwarded-For` with the client IP.

The web build reads `apps/web/.env` to inline `NEXT_PUBLIC_*` values, then
deletes the env files from the build output, so the image holds no env file. The
running container gets its variables from `env_file`. Builder cache on the host
still holds the build layers, so do not push that cache anywhere public.

## Remote MCP

Optional. `./setup.sh` adds the `mcp` profile unless `SETUP_ENABLE_MCP=0`.

The hosted platform serves MCP at `https://post-engineer.com/mcp` and publishes
the process on `127.0.0.1:8081`. A self-hosted install does not publish that
host port. Caddy sends `/mcp` and `/mcp*` to the MCP container on port 8081.
`MCP_OAUTH_ISSUER` is the site origin and `MCP_RESOURCE` is
`https://YOUR_DOMAIN/mcp`.

Point a remote client at `https://YOUR_DOMAIN/mcp`. The stdio npm package is
unchanged; set `POST_ENGINEER_API_URL` to the same origin.

## Cloudflare R2

Signed uploads and persona photos live in the R2 bucket `videos`.

1. Create the bucket and an API token that can read and write objects in it.
2. `./setup.sh` stores `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, and
   `R2_SECRET_ACCESS_KEY` in `apps/web/.env`. Without them, upload routes
   answer `503 STORAGE_NOT_CONFIGURED`.
3. Add this CORS policy so the browser can `PUT` to the presigned URL:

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

4. Do not expire `{userId}/direct-uploads/` objects. A scheduled post keeps its
   upload until it publishes.

The same bucket holds persona photos (`personas/…`) and scheduled images
(`uploads/…`). They need no CORS rule. Objects created before the move may
still be in Supabase Storage; `node apps/web/scripts/migrate-storage-to-r2.mjs`
copies them (see
[supabase/README.md](../supabase/README.md#media-storage-cloudflare-r2)).

A video upload is capped at 200 MB and an image at 8 MB. The `PUT` must send
the `Content-Type` declared at `create_upload`.

## Rate-limit IP resolution

The web app buckets clients by IP. Off Vercel, `x-vercel-forwarded-for` is
ignored (it is trusted only when `VERCEL=1`). The limiter reads the last entry
of `X-Forwarded-For`. Caddy sets that header to `{client_ip}`, which replaces
any value the client sent. If a proxy appends instead, every visitor shares
the proxy's bucket and the limiter blocks real traffic. The remote MCP
pre-auth limiter uses the same last-hop rule, then `X-Real-IP`, then the
socket. With the Caddyfile in `selfhost/`, a missing forwarded header would
make every MCP client look like the Docker network, so the file always sets
the header.

Keep SSH limited to keys you control, keep the host patched, and leave the
database on the Supabase network rather than on the VPS.

## Backups

- **Postgres.** Hosted Supabase includes point-in-time recovery. If the
  database is your own Postgres, take a daily `pg_dump` and store it off the
  VPS.
- **The R2 `videos` bucket.** Rows store object paths (`personas/{userId}/…`,
  `uploads/…`, direct uploads). Restore the bucket with the database, under
  the same paths. The legacy `personas_storage_own_all` policy reads only the
  first path segment; keep that shape for objects that were never moved.
- **`apps/web/.env` and `selfhost/.env`.** Keep an encrypted copy. The web
  file holds `TOKEN_ENCRYPTION_KEY`, which decrypts OAuth tokens at rest.
  Losing it makes stored tokens unreadable. The migrate file holds the
  database connection string.

## Updating

```bash
git pull
docker compose -f selfhost/docker-compose.yml --profile mcp up -d --build
```

Migrate runs again: `supabase db push` applies migrations newer than the ones
already recorded, and `self-hosted.sql` is safe to run a second time. Drop
`--profile mcp` when the MCP service is not in use. Release notes call out new
required variables; the names live in `apps/web/.env.example`.

`GET /api/version` identifies the build when `VERSION`, `PR_NUMBER`, `BUILD`,
and `COMMIT` are exported before the Compose build. `REQUIRED_MCP_VERSION` is
the `post-engineer-mcp` version this web accepts. Any other MCP version gets
`426 MCP_VERSION_MISMATCH`.

## Scheduler

`GET /api/version` reports `schedulerEnabled`. The production image leaves the
scheduler on. `SCHEDULER_ENABLED=false` in `apps/web/.env` turns it off after
the web container is recreated. The scheduler logs each job at startup and
each publish tick. A publish failure can also go to the optional Discord
webhook and the owner email (`RESEND_API_KEY` and `ACCOUNT_BREAK_FROM`).
