# wakeup

A Cloudflare Worker with one Durable Object class, `Wakeup`, that wakes the Vercel-hosted web app at an exact time for one item. Each key gets its own Durable Object and its own single alarm. There is no cron: the Worker only runs when a wakeup is scheduled or cancelled and when an alarm fires.

## API

All requests need `Authorization: Bearer <WAKEUP_API_TOKEN>`.

- `PUT /v1/wakeups/<key>` with `{"at": <epoch ms>, "version": <integer>}` schedules or moves the wakeup. A lower version than the stored one is ignored.
- `DELETE /v1/wakeups/<key>?version=<integer>` cancels it. PUTs at or below a cancelled version are ignored afterwards.
- Every stored record carries a `seq` that only grows, so a 2xx clears the exact record that fired and never a PUT or DELETE that landed while the fire was in flight. A same-version PUT (an app re-sync) is a new write and survives; a duplicate delivery of the same write stays harmless.

Keys: `slot:<uuid>`, `media:video_upload:<uuid>`, `media:slot_image:<uuid>`, `token:<uuid>`, `metrics:<uuid>`. The kind picks the route on `VERCEL_ORIGIN`:

| kind | route |
| --- | --- |
| slot | `/api/internal/publish-slot` |
| media | `/api/internal/expire-media` |
| token | `/api/internal/refresh-token` |
| metrics | `/api/internal/collect-metrics` |

When the alarm fires the Worker POSTs `{"key", "at", "version"}` with `x-wakeup-timestamp` (unix seconds) and `x-wakeup-signature` (hex HMAC-SHA256 of `timestamp + "." + body` with `WAKEUP_SIGNING_SECRET`). A 2xx or a 400 clears the wakeup; anything else retries after 30 s, 2 min, 10 min, 30 min, 2 h and 6 h, then every 6 h until a delivery succeeds or a newer PUT or a DELETE replaces the wakeup. The Worker never drops a wakeup on its own, so a long Vercel outage or a misconfigured secret delays posts but never leaves one marked as scheduled with no alarm.

## Deploy

```sh
wrangler secret put WAKEUP_API_TOKEN
wrangler secret put WAKEUP_SIGNING_SECRET
wrangler deploy

wrangler secret put WAKEUP_API_TOKEN --env preview
wrangler secret put WAKEUP_SIGNING_SECRET --env preview
wrangler deploy --env preview
```

Set `VERCEL_ORIGIN` in `wrangler.toml` (production and `[env.preview]`) to the https origin of the web app before deploying.

## Develop

```sh
pnpm test
pnpm typecheck
```
