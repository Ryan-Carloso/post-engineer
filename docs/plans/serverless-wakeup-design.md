## Problem

Post Engineer runs on a VPS because publishing depends on a long-running Node process. Verified on `main` (`444ee06e`):

- `apps/web/instrumentation.ts` calls `startInternalScheduler()` (`apps/web/lib/scheduler-jobs.ts`), which runs `createScheduler()` (`apps/web/lib/scheduler.ts`) on a `setInterval` of 60 s.
- Each tick runs 4 jobs, guarded by the Postgres lease RPCs (`try_acquire_scheduler_lease`, `get_scheduler_last_success`, `record_scheduler_success`, `release_scheduler_lease`):

| Job | Cadence | What it does |
|---|---|---|
| `publish-due` | every tick | `expireInactiveReadySlots`, then loops `claim_next_publish_slot` (`FOR UPDATE SKIP LOCKED`) up to 20 slots / 10 min budget (`PUBLISH_DUE_MAX_SLOTS_PER_TICK`, `PUBLISH_DUE_TICK_BUDGET_MS`) |
| `post-metrics` | hourly | `collectPostMetrics` + `collectPostMetricsDaily`, 90 s budget |
| `video-upload-sweep` | hourly | `sweepExpiredVideoUploads` + `sweepExpiredSlotImages` |
| `social-token-refresh` | daily | refreshes Instagram / Threads long-lived tokens |

- Retries and waits are already stored in the DB, not in memory: `publish_not_before`, per-account `publish_outcomes` with `retryAt` (30/120/600 s, `PUBLISH_RETRY_DELAY_SECONDS`) and `publish_in_progress` re-checks every 60 s (`PUBLISH_IN_PROGRESS_DELAY_SECONDS`).
- A single provider call may run up to 25 min (`PUBLISH_CALL_TIMEOUT_MS`), the attempt lease is 30 min (`ATTEMPT_LEASE_SECONDS`), the publish ledger lease is 30 min with a 10 min heartbeat.

## Design decision (owner, 2026-12-10)

- Run the web app on **Vercel Hobby**, not Pro.
- **No cron and no periodic schedule of any kind**, on Vercel or on Cloudflare. Work happens only because a post is due, an upload expires, or a user is active.
- **No tick.** Each post is woken at its own time by a **Cloudflare Durable Object alarm** (one object per post): when a slot becomes publishable, the API sets that post's alarm to the exact publish time; the alarm calls the Vercel publish route at that time. Editing a post moves its alarm; deleting it removes the alarm.
- Moving the whole app to Cloudflare is out of scope for now; only the wake-up runs there.
- **Native scheduling where the network supports it (owner, 2026-12-11).** YouTube, Facebook (videos, and text/link posts) and Fanvue get the post uploaded ahead of time and publish it themselves at the set time. Every other network is published by the alarm. Editing or deleting a post that is already scheduled on a network changes or removes it there through the API; where the API cannot, the post shows a clear action button (section 10).
- **Remote MCP stays, served by Vercel.** The separate MCP HTTP container on the VPS is retired; the existing `/mcp` route of the web app is the only remote endpoint (section 9).
- **Media bytes never pass through a function on the way in.** The browser gets a signed URL and uploads straight to storage (R2 today); the API only stores the reference.
- **Publishing:** networks that ingest by URL get a presigned URL; networks that need bytes get them streamed from storage, in resumable chunks where the network supports it.

## Platform limits this design must respect (checked 2026-12-10)

Vercel (Hobby):
- Function max duration **300 s** (Pro: 800 s, 1800 s beta). Source: vercel.com/docs/functions/limitations
- Request body **4.5 MB** (20 MiB beta needs the 4 GB Pro memory size).
- Cron Jobs on Hobby: **once per day**, precision ±59 min. Schedules (beta) on Hobby: at most every 15 min with a fixed 15 min jitter, 5,000 runs/month.
- Included usage: 1M invocations, 4 CPU-hrs Active CPU, 360 GB-hrs provisioned memory, 10 GB Fast Origin Transfer per month. A Hobby team over its limits can be paused.
- Vercel Terms, section 4: Hobby is for "personal or non-commercial use". post-engineer is free and open source, so it fits; see Decided.

Cloudflare Durable Objects alarms (Workers Free plan):
- Each Durable Object holds **one alarm** at a time (`setAlarm(ms)`); setting it again replaces it, `deleteAlarm()` removes it. No maximum future time is documented.
- At-least-once execution. An uncaught error in `alarm()` is retried up to 6 times with exponential backoff from 2 s; the docs advise catching errors and setting a new alarm instead.
- Free plan: 100,000 requests/day (HTTP, RPC and alarm invocations all count), 13,000 GB-s/day duration, 100,000 rows written/day (each `setAlarm` is one row written), 5 GB stored. Only SQLite-backed objects. Over a limit, operations fail until 00:00 UTC.
- Workers Free: 10 ms CPU per invocation; waiting on `fetch` does not count as CPU and has no fixed time limit; an alarm handler has 15 min wall time.
- Sources: developers.cloudflare.com/durable-objects/api/alarms, /durable-objects/platform/pricing, /workers/platform/limits (read 2026-12-11).

## Architecture

### 1. Dispatcher abstraction (keeps self-hosting working)

`SlotDispatcher` with two implementations, chosen by `PUBLISH_DISPATCH=wakeup|interval`:
- `interval`: today's scheduler, unchanged. Default for `selfhost/` and Docker.
- `wakeup`: everything below. Used on Vercel. `startInternalScheduler()` does not start.

### 1b. The wake-up Worker (`apps/wakeup`, Cloudflare)

A small Worker plus one Durable Object class `Wakeup`, deployed with Wrangler. It knows nothing about posts; it only fires a signed request at a set time.
- **Key per item:** `slot:<slotId>`, `media:video_upload:<id>`, `media:slot_image:<id>`. `idFromName(key)` gives one object per item, so each item has exactly one alarm.
- **Set:** Vercel calls `PUT /v1/wakeups/<key>` with `{ at, version }` and `Authorization: Bearer <WAKEUP_API_TOKEN>`. The object stores `{ key, at, version }` and calls `setAlarm(at)`, which replaces any earlier alarm. A `version` lower than the stored one is ignored, so an older write that arrives late cannot move the alarm back.
- **Cancel:** `DELETE /v1/wakeups/<key>?version=` calls `deleteAlarm()` and clears storage (same version rule).
- **Fire:** `alarm()` sends `POST <VERCEL_ORIGIN>/api/internal/<route for the key's kind>` with body `{ key, at, version }`, headers `X-Wakeup-Timestamp` and `X-Wakeup-Signature` = HMAC-SHA256 of `timestamp + "." + rawBody` with `WAKEUP_SIGNING_SECRET`. The origin and routes are fixed in the Worker's config, never taken from a request, so the Worker cannot be used to call other sites.
- **Delivery:** 2xx → clear the stored `{ key, at, version }` only if the exact write that fired is still stored, and never call `deleteAlarm()` there. A Durable Object accepts other requests while it waits on a `fetch`, so the publish handler's own `PUT` (watchdog, next check, an early fire that re-synced the same `dispatch_version`) can land during the fire, and an unconditional clear would erase it. Comparing versions alone is not enough: a same-version PUT re-syncs with the version that fired. Each stored write therefore carries a growing `seq`, compared on clear and on retry, so a later write of any kind survives while a duplicate delivery of the same write stays harmless. Any other answer or a network error → the handler catches it and sets its own next alarm at 30 s, 2 min, 10 min, 30 min, 2 h, 6 h (6 tries, about 9 h), then stops and logs. It never relies on the built-in retries, so a fire cannot loop forever.
- **Budget per post on the free plan:** about 2 requests and 1 row written per set or move, 1 request per fire. 100,000 requests/day is far above expected volume. Duration counts too: a fire is billed for the whole time the object waits on the `fetch` (128 MB × seconds). Because the publish handler answers as soon as it has claimed (section 3), a fire waits a few seconds, not up to 300 s, which keeps far below 13,000 GB-s/day. The quota test records both requests and GB-s.


### 2. Dispatch on write

- New columns on `scheduled_posts`: `dispatch_at timestamptz`, `dispatch_version bigint`, `dispatch_set_at timestamptz` (null when the last set failed), plus an index on `(status, dispatch_at)`.
- Each account's outcome in `publish_outcomes` stores its own `next_event_at`: the publish time (`greatest(slot_at, publish_not_before)`) for an alarm account; for a native account (section 10) the upload step (now), the access check (15 min before) and the confirm (5 min after); for any account the next retry, processing check (section 4b) or resumable-upload hop (section 7).
- `dispatch_at` = the earliest pending `next_event_at` across the slot's accounts while `status in ('ready','publishing')`, else null. A slot has one alarm, always at its next event.
- `syncSlotDispatch(slotId)` runs after every write that creates a slot, changes `slot_at`, approves, retries, replaces media, cancels or deletes it (today: `app/api/schedule/**`, `app/api/media/publish-existing/**`, `lib/videos/scheduled-upload-slots.ts`, `lib/pipeline-posts.ts`, `lib/persona-pipeline-store.ts`, `approve/publish-held.ts`, and the publisher itself). It:
  - increments `dispatch_version` in the same update that changes the slot, then sets the alarm for `slot:<slotId>` at `dispatch_at` with that version;
  - cancels the alarm (same version rule) when the slot is no longer publishable;
  - if the call to the Worker fails, leaves `dispatch_set_at` null, logs once, and the post detail shows "not scheduled, retry". The user-activity hook (section 6) sets the alarm again for that user's ready slots with no confirmed alarm.
- **Early or stale fire re-syncs.** A fire whose slot is not yet due, or whose version is lower than `dispatch_version`, calls `syncSlotDispatch` for that slot before answering `200`. This is one extra call per stale fire, so it stays bounded, and it repairs the case where a late write left the alarm at the wrong time.
- **Scheduling horizon.** No limit from the alarm itself (none documented). Posts can be scheduled as far ahead as the app allows today; the preview test sets one a year ahead to confirm.
- Add a lint like `publish-required-fields`: any path that writes `status`, `slot_at` or `publish_not_before` on `scheduled_posts` must call `syncSlotDispatch` or carry a typed exemption.

### 3. Publish handler `POST /api/internal/publish-slot`

- `export const maxDuration = 300`. Verify `X-Wakeup-Signature` on the raw body and reject a timestamp older than 5 min; reject with 401.
- New RPC `claim_publish_slot(p_slot_id, p_now, p_lease)`: same rules as `claim_next_publish_slot` (status, `access_until`, `FOR UPDATE SKIP LOCKED`) for one slot id, except that it is due when `dispatch_at <= p_now` instead of `slot_at <= p_now`, so native upload steps and checks before `slot_at` can be claimed (section 10). The handler then works only on the accounts whose own event is due.
- Not claimable (edited, deleted, already published, not due): return `200`; only the not-due and lower-version cases re-sync (section 2). A `version` lower than `dispatch_version` is also a no-op. This makes stale and duplicate fires harmless.
- Row locked by another writer (`SKIP LOCKED` found nothing): return `503`, so the Worker tries again in 30 s. A `200` here would drop the fire whenever any other write held the row.
- Claimed: answer `202` at once and run `publishSlot` in `after()`, with a time budget of about 240 s from the start of the invocation, account by account, persisting outcomes after each account (existing `persistOutcomes`). The Worker only waits for the claim, and the watchdog (section 4) covers an `after()` that is killed.
- **Every provider call gets a deadline.** Today the budget is only checked between accounts (`publishWithTimeout` in `publisher/publish-accounts.ts`), so one slow call can still be killed at 300 s. Pass every provider call an `AbortSignal` that ends at invocation start + 270 s, and stop starting new work after 240 s.
- At the end, call `syncSlotDispatch`: the alarm is set again at `publish_not_before` for retries (30/120/600 s) and `publish_in_progress` re-checks (60 s), or immediately when the budget ran out with accounts still pending.
- Owner's access lapsed (`access_until <= now`, which `claim_publish_slot` refuses): the handler expires that one slot with a new RPC `expire_inactive_slot(p_slot_id, p_now)` (same rules as `expire_inactive_ready_slots`, one id) and cleans up its media as the tick does today. This replaces the `expireInactiveReadySlots` call that ran every minute.
- Before calling Instagram or Threads, refresh the account token if it expires within `TOKEN_REFRESH_WINDOW_MS` (section 6).
- Return `202` once claimed and `200` for a no-op; `5xx` only for a locked row or infrastructure failures before the claim (the Worker retries those); `400` for an invalid payload, which the Worker does not retry.

### 4. Crash watchdog instead of a 30 min lease

- `ATTEMPT_LEASE_SECONDS` goes from 30 min to about 6 min (longer than `maxDuration`). On claim, `syncSlotDispatch` sets the alarm at lease expiry, so a killed invocation resumes through the existing `resumed` path.
- `publish_in_progress` means another attempt still holds the publish ledger for that account (it is not Instagram processing). Its re-check wait is capped by `ATTEMPT_LEASE_SECONDS` in `outcomes.ts`; give it its own constant and the backoff in section 4c.
- `PUBLISH_CALL_TIMEOUT_MS` is resized to fit one invocation. Work that spans several invocations (processing checks in section 4b, resumable uploads in section 7) keeps the publish ledger: the account outcome stores the ledger claim token, and each hop renews it with the existing `touch_publish_ledger` for the time until the next check plus a margin (`PUBLISH_LEDGER_LEASE_SECONDS` becomes that margin). Without this, the next hop would find the row expired and either claim it again or mark it unknown. The 10 min `setInterval` heartbeat (`upload/publish-ledger-heartbeat.ts`) never fires inside 300 s; remove it in `wakeup` mode.
- **Stuck `publishing` slots.** If a watchdog fire is lost, the slot would stay `publishing` for good. The user-activity hook (section 6) also re-arms `publishing` slots whose lease has expired, and so does the Worker's last failed try (it calls nothing; the next activity finds it).

### 4a. Never post twice after a killed invocation

If Vercel kills an invocation after the network accepted the post but before `record_publish_ledger`, the expired `in_progress` ledger row is claimed again and the post goes out twice (`062_publish-ledger-unknown.sql`, `claim_publish_ledger`). With 300 s kills this stops being rare.
- Abort well before 300 s (deadline above), so a normal run always records its result.
- A ledger row that expired while `in_progress`, with no stored claim token and no stored remote id for a planned next hop, is not retried blindly: where the network lets us check (look up the post or media id we stored before the final call), check and record; otherwise mark it `publish_unknown` and ask the owner, as the existing unknown path does.

### 4b. Waiting for a network to process media

Several networks are polled inside one invocation today, which does not fit 300 s:
- Threads container status: 30 × 10 s, up to 300 s (`lib/threads.ts`).
- Instagram container status: up to 120 s (`lib/instagram.ts`).
- Pinterest media status: 24 × 5 s (`lib/pinterest.ts`).
- Bluesky video job: up to 60 s (`lib/upload/bluesky-handler.ts`).
- Fanvue media status: up to 2 min, after an upload of up to 10 min (`lib/fanvue-media.ts`).

For each: create the container or upload, store its id in that account's outcome (`pending_remote: { id, checks, firstCheckAt }`), return, and set the slot's alarm for the next check. Checks back off (15 s, 30 s, 1 min, 2 min, 4 min, 8 min, then every 15 min) up to a per-network cap (default 30 min in total, 10 checks), then the account fails as a normal transient error. A short first poll (under 20 s) inside the same invocation is kept, so small images still publish in one call.

### 4c. Every chain ends

Anything that sets the next alarm for itself must have a limit, stored in the database:
- **Continuations** (budget ran out): `scheduled_posts.dispatch_hops`, reset when a new attempt starts; after 12 hops the remaining accounts fail with a clear message.
- **`publish_in_progress` re-checks**: 60 s, 2 min, 4 min, 8 min, 16 min, then fail (was every 60 s, up to 30 times).
- **Binding-read deferral** (`publisher/publish-slot.ts`, "leaving the slot for the next tick", every `BINDING_RETRY_DELAY_SECONDS`): counted against the same 3 transient retries, instead of forever.
- **Network processing checks**: section 4b cap.
- **Worker delivery**: 6 tries (section 1b).
- **Media expiry re-arms**: at most one per real extension (section 6).

### 5. No reconcile job: what that costs

There is no periodic repair job. Stated plainly:
- A fire that never lands (Cloudflare incident, or all 6 tries failed while the site was down for more than about 9 h) is **not recovered** automatically. The post stays `ready` past its time until the owner opens the site or uses the MCP: the user-activity hook then finds overdue `ready` slots of that user with no confirmed alarm, or whose alarm time has passed, and `publishing` slots whose lease has expired, and sets their alarm again. A user who never comes back gets that post late or never.
- A failed enqueue at write time is handled the same way: shown to the user, repaired on their next activity.

### 6. The other three jobs, without a schedule

| Job today | Replacement | Trigger |
|---|---|---|
| `post-metrics` hourly (`collectPostMetrics` + `collectPostMetricsDaily`) | Current count read live when asked for; snapshots at 3, 7 and 28 days collected by at most one alarm per user per day; YouTube chart from YouTube Analytics | A metrics page or MCP call (live count); the user's daily metrics alarm (snapshots) |
| `video-upload-sweep` hourly | One alarm per upload / slot image at its expiry time | Creating the upload, or setting `media_expires_at` |
| `social-token-refresh` daily | One alarm per account at token expiry minus `TOKEN_REFRESH_WINDOW_MS` (10 days) | Connecting the account, and every refresh |

**User-activity hook.** One function, `onUserActivity(userId)`, called from the signed-in app layout (server side), from `requireSupabaseSession` (`lib/request-auth.ts`, because client-side navigation does not render the layout again) and from the MCP tool wrapper (both stdio-backed API calls and Streamable HTTP). It runs in `after()` so the response is not delayed, and costs no wake-up request. It is rate limited per user with an atomic claim in Postgres (`user_profiles.activity_hook_at`, updated only if older than `ACTIVITY_HOOK_MIN_INTERVAL`, default 1 h), so two tabs or a busy agent run it once. Inside a 45 s budget it:
1. sets the alarm again for that user's overdue or unscheduled `ready` slots and expired `publishing` slots (section 5);
2. sets the token alarm again for that user's accounts that have none confirmed;
3. sets the user's metrics alarm again if posts have pending snapshots and no alarm is confirmed (below).

**Metrics: live count, snapshots at 3, 7 and 28 days, at most one alarm per user per day (owner decision, 2026-12-11).**

- **Windows** become `3d`, `7d` and `28d` (`METRICS_WINDOWS` in `lib/metrics/metrics-query.ts`, `shared/contracts/metrics.ts`, `experiments.ts`, `posts.ts`, and the `post_metrics` window check constraint). `24h` is no longer collected; existing `24h` rows stay readable as history.
- **One alarm per user, at most one fire per day.** Key `metrics:<userId>`. When a post is published, its 3, 7 and 28 day marks are known; the user's alarm is set to the earliest pending mark, but never earlier than 24 h after its last fire. When it fires, `POST /api/internal/collect-metrics` collects every post of that user whose mark has passed and that has no snapshot for that window yet (the same logic as `collectPostMetrics` today, for one user), within a 240 s budget, then sets the alarm to the next pending mark (again at least 24 h later). With no pending mark, the alarm is deleted. So a user with no recent posts has no alarm at all, and a snapshot can be up to a day late, which is fine for 3, 7 and 28 day figures.
- A post whose mark was missed (alarm lost, budget ran out) is collected at the next fire; the snapshot stores its real age (`collected_at - published_at`), so a 3-day reading taken at 3.6 days is labelled as such.
- **Current count, live.** Separate from the snapshots: a metrics page, a post detail or an MCP metrics call reads the current counts from the network and stores them as that post's latest reading (one row per post and account in `post_metrics_latest`, with `fetched_at`). Rate limit: reuse a reading younger than `METRICS_REFRESH_MIN_AGE` (default 1 h), per post; cap one request at 50 posts and 45 s. Views per day since posting is shown next to it.
- **YouTube** keeps its growth chart from the YouTube Analytics daily series (`day` dimension), read on request and cached with the same rate limit. Retention (`youtube-retention.ts`, `/api/metrics/retention-curve`) stays.
- **Removed:** the hourly job, `post-metrics-reopen.ts`'s tick-driven reopening (a missed window is handled by the next fire), and the daily series (`post_metrics_daily`, `post_metrics_daily_attempts`, `find_post_metrics_daily_due`, `collectPostMetricsDaily`). Drop those tables in a later migration, after one release that no longer writes them.

What changes with it (checked on `main`):
- **Prompt experiments** (`/api/experiments`, `lib/experiments/*`, MCP `compare_prompts`): same as today with `3d` in place of `24h`.
- **MCP** post metrics and `compare_prompts`: `window` accepts `3d`, `7d`, `28d`; responses also carry the live count, `fetched_at` and views per day.
- **"Last 24h" view** (`lib/metrics/last-24h*.ts`, `app/(main)/metrics/last-24h-view.tsx`): needed the daily series. Keep it for YouTube (from Analytics), remove it for other networks.
- **Persona memory** (`lib/persona-memory-store.ts`) keeps reading `post_metrics`.
- The MCP docs and install prompt (`mcp-docs-section.tsx`, `mcp-install-prompt.ts`, `server-instructions.ts`, `intent-library.ts`) change `24h` to `3d`.
- The metrics coverage card stays, counting `3d` / `7d` / `28d`.

**Upload expiry alarms.** `createUpload` (15 min TTL; slot uploads are kept until slot time + 24 h, `upload-expiry.ts`) and every write of `media_expires_at` (7 days after a failure, `FAILED_MEDIA_RETENTION_DAYS` in `publisher/media-retention.ts`) set the alarm for `media:<kind>:<id>` at the expiry; it fires `POST /api/internal/expire-media` with that key. The handler re-reads the row and deletes only if it is still expired and unused, using the same conditions as `sweepExpiredVideoUploads` / `sweepExpiredSlotImages` for one id. A changed expiry moves the same alarm; a fire that arrives early finds the row not expired and does nothing. `video_uploads.expires_at` is also changed inside the SQL functions `retain_slot_media` and `retry_failed_slot` (migrations 103 and 106) and in `keepScheduledUpload` (`signed-upload.ts`): each caller syncs the alarm after the call. The lint in section 2 also covers writes of `expires_at` and `media_expires_at`. The sweep today extends an upload still attached to a live slot (`keepScheduledUpload` in `signed-upload.ts`); the handler does the same and moves the alarm to the new expiry.

**Token refresh alarm.** Connecting an Instagram or Threads account, and every successful refresh, sets the alarm for `token:<accountId>` at the new expiry minus `TOKEN_REFRESH_WINDOW_MS` (10 days today). It fires `POST /api/internal/refresh-token`, which re-reads the account and runs the existing refresh for that one account (`refreshTokenIfNeeded(accountId)`); a fire for an account already refreshed, disconnected or deleted does nothing. Disconnecting the account deletes the alarm. A failed refresh is retried by the Worker's backoff; an unauthorized refresh still calls `notifyAccountBreak`. `refreshTokenIfNeeded` also runs before any Instagram / Threads call (publish, metrics) as a safety net. An idle account no longer expires because its owner was away.

### 7. Media: in, through storage, out

In:
- The web composer already uploads directly to R2 (`/api/videos/upload-url` → `PUT` → `/api/videos/uploads/[uploadId]/complete`). Keep it.
- `/api/upload-content` accepts multipart up to 200 MB (`UPLOAD_CONTENT_MAX_BODY_BYTES`) and publishes synchronously. It is used by the MCP stdio `publish_video` `from_file` path (`apps/mcp/src/client-publish-uploaded.ts`). On Vercel this fails at 4.5 MB and could exceed 300 s. Move the stdio client to `create_upload` / `complete_upload` (already used by the remote MCP surface) and make direct publish asynchronous: create a slot due now, dispatch it, return the slot id, let the agent poll status.
- `/api/videos/publish-by-id`, which the MCP calls after `complete_upload` (`apps/mcp/src/client-publish-uploaded.ts`), also publishes inline today (`publishUploadedVideo` runs `PUBLISH_HANDLERS`, `lib/videos/publish-uploaded.ts:222`, including the Threads poll and the YouTube, LinkedIn and Rumble uploads). It becomes asynchronous the same way.
- Persona photos (up to 10 MB, `apps/mcp/src/limits.ts`; the web app's `/api/persona` `POST` and `PATCH` also take them as multipart, `app/api/persona/route.ts`) and `publish-existing` images (base64 up to 8 MB, about 10.7 MB of JSON, `schema.ts` and `apps/mcp/src/tools-publish-existing.ts`) are over 4.5 MB: both move to signed uploads.

Signed upload safety. Every new signed upload (MCP video, persona photo, `publish-existing` image) reuses the composer's flow (`lib/videos/upload-storage.ts`, `lib/storage/r2-objects.ts`) and keeps its rules:
- Only a signed-in user or a valid API key or MCP token can ask for a link, with the existing per-user rate limit (`RATE_LIMITS.signedVideoUpload`).
- The bucket stays private; there is no public write or list.
- Each link is a `PUT` for one object key that the server picks under that user's prefix, with the content type signed in; the client cannot choose the key.
- Links expire within minutes (`VIDEO_UPLOAD_TTL_MS`, 15 min today; images can use less).
- A signed `PUT` cannot cap the size, so `complete` checks size (`HEAD`) and file type (first bytes) against the limit for that kind, deletes the object and refuses on a mismatch. An upload never completed is deleted by its expiry alarm (section 6).
- Signed URLs are never logged or returned outside the response that issued them.

Out:
- URL ingest, already in place since #988: Instagram, Threads, Facebook (`URL_INGEST_PROVIDERS`).
- Bytes needed: YouTube, LinkedIn, Bluesky, Pinterest, Telegram, 3Speak, Rumble, Fanvue.
  - Resumable across invocations: YouTube (replace the single `videos.insert` stream with the resumable protocol, persisting session URI and offset in the account outcome), LinkedIn (`initializeUpload` part URLs, persist uploaded part ETags, then finalize), 3Speak (tus, already reads the offset with `HEAD`).
  - Single request: Bluesky, Pinterest, Telegram, Rumble, Fanvue. Each must finish within one invocation; measure with the largest allowed file and document the effective limit per network on Hobby.
- **Memory, phase 1.** Every bytes handler takes a `FormData` and reads the whole file into memory (`arrayBuffer()` in the Rumble, Telegram, Bluesky, 3Speak, LinkedIn, Fanvue and Pinterest handlers and `upload/handlers.ts`; `publish-accounts.ts` builds the `FormData`). The largest file is 200 MB (`MAX_VIDEO_UPLOAD_BYTES`, `shared/contracts/upload-types.ts`), well under the 2 GB of memory a Hobby function has. Phase 1 keeps reading into memory and only removes the `/tmp` spool: `publisher/store.ts` opens videos through `spoolToMediaFile` (`lib/storage/spooled-media.ts`, writes to `tmpdir()`); read from R2 into memory instead. Streaming into each provider, which changes the `PUBLISH_HANDLERS` interface, is a follow-up.
- Upload session URIs are secrets: scrub them from logs and `publish_outcomes` responses.

### 8. In-memory state and startup side effects

- `lib/rate-limit.ts` keeps counters in a process `Map`; on Vercel each instance has its own, so limits multiply. Move to a shared store (Upstash Redis or Postgres). Same for `apps/mcp/src/http-rate-limit.ts` if the MCP HTTP server also moves.
- Scheduler `poolBackoff` and `running` maps disappear with the tick. The outage tracker (`createOutageTracker` in `publisher/job.ts`, `outage.ts`) dedupes error logs to PostHog while Postgres is unreachable, per process; it cannot live in Postgres. Drop it in `wakeup` mode.
- `announcePublishScheduler()` posts to Discord on every start; on Vercel that is every cold start. Remove it in `wakeup` mode or move it to the deploy.
- `reportSchemaDrift()` runs on every production start; move it to the deploy workflow.
- **Work started without waiting is lost.** A function stops when its response is sent. The repo uses `after()` once (`app/api/persona/route.ts`), but wraps a `void (async () => …)()` in it, so the promise is not awaited and can still be dropped; make it return the promise. Wrap these in `after()` with the promise returned (or await them): owner mails and Discord posts in `publisher/publish-slot.ts`, `markAccountNeedsReconnect` (`account-unauthorized.ts`), R2 cleanups (`upload/handlers.ts`, `upload/threads-handler.ts`, `upload/facebook-handler.ts`, `videos/publish-uploaded.ts`) and the PostHog flush (`posthog-server.ts`). Without the hourly sweep, a dropped cleanup leaves a file in R2 for good.
- **Safe default on Vercel.** `isSchedulerEnabled()` is true whenever `NODE_ENV=production` (`scheduler-jobs.ts`). When `VERCEL=1`, `assertServerEnv` fails unless `PUBLISH_DISPATCH=wakeup`, so a missing env var cannot start a `setInterval` in every warm instance.
- The MCP prompt catalog cache (`apps/mcp/src/index.ts`) has no expiry; give it a TTL of a few minutes.
- `assertServerEnv` requires `WAKEUP_URL`, `WAKEUP_API_TOKEN` and `WAKEUP_SIGNING_SECRET` when `PUBLISH_DISPATCH=wakeup`. The Worker gets the same token and secret and `VERCEL_ORIGIN` as Wrangler secrets.

### 9. Remote MCP on Vercel

Today Caddy sends `/mcp*` to the `apps/mcp` container (`selfhost/Caddyfile`, `apps/mcp/docker-compose.yml`, `restart: unless-stopped`), so it is a second always-on server. The web app already has a stateless remote endpoint, `apps/web/app/mcp/route.ts` (`handleMcpWebRequest`, `sessionIdGenerator: undefined`), and the `/.well-known/oauth-protected-resource`, `oauth-authorization-server` and `jwks.json` routes. Compared with the container it already does OAuth verification, the scope check, the Origin check, a pre-auth and a per-user rate limit, and a 1 MB body limit. What the container has and the route does not:
- `/health`, used only by the Docker healthcheck: not needed on Vercel.
- Its own rate limiter (`http-rate-limit.ts`): replaced by the shared store in section 8.

So on Vercel `/mcp` is served by the web route and the container is not deployed. Self-host can keep the container or send `/mcp` to the web app. The installed (stdio) MCP package keeps working against the API as today.

Cost to note: the route builds `PostEngineerClient` with the public base URL, so each tool call calls the app's own API over HTTPS. That is at least 2 invocations per tool call, and the outer one waits for the inner one, so the slowest tool call must fit 300 s. Calling the API handlers in-process would halve that; it is a follow-up, not required for the move.

MCP contract: the MCP is in beta, so there is no compatibility period. Direct publish becomes asynchronous and `window` takes `3d` / `7d` / `28d` instead of `24h` in the same release, and `REQUIRED_MCP_VERSION` is raised. Old installed clients are then refused by the existing version gate (`apps/web/lib/mcp-version-gate.ts`) and have to upgrade.

### 10. Native scheduling on the network

What each network's API allows (official docs, read 2026-12-11):

| Network | Schedule ahead | Edit while scheduled | Delete while scheduled | Plan |
|---|---|---|---|---|
| YouTube | Yes: `videos.insert` with `status.privacyStatus=private` and `status.publishAt`; only for a video never published | Yes: `videos.update` changes `publishAt` (must resend `privacyStatus=private`), title, description, tags; `thumbnails.set` for the thumbnail. The video file cannot be replaced | Yes: `videos.delete` | Native |
| Facebook | Videos: `published=false` + `scheduled_publish_time`, 10 min to 6 months ahead. Text/link posts on `/feed`: 10 min to 30 days. Photos: not documented | Not documented for a scheduled video or post (the `scheduled_posts` edge refuses edits) | General `DELETE` on the object; not documented for scheduled items | Native for videos and feed posts inside the window; photos and anything further ahead use the alarm. Edit falls back to the button until a preview test shows the API accepts it |
| Fanvue | Yes: `publishAt`, at most 1 year ahead | Yes: `PATCH /posts/{uuid}` changes `publishAt`, text, media, price, audience; `publishAt: null` publishes at once | `DELETE /posts/{uuid}` (soft delete); not stated for scheduled posts | Native |
| Instagram | No: publish only; a container expires after 24 h | — | — | Alarm |
| Threads | No | — | — | Alarm |
| LinkedIn | No: Posts API accepts only `PUBLISHED` on create | — | — | Alarm |
| Pinterest | No: Pinterest staff, 2023: "it is not possible to schedule Pins via the Pinterest API" | — | — | Alarm |
| Telegram | No for bots (scheduling exists only in the user API) | — | — | Alarm |
| Bluesky | No documented scheduling | — | — | Alarm |
| 3Speak | No documented scheduling (the app uses the studio API) | — | — | Alarm |
| Rumble | No documented scheduling in `simple-upload` | — | — | Alarm |

How it works:
- **When the upload happens.** For a native account, the upload runs when the slot becomes publishable (created, approved, or edited back to ready), through the same handler and alarm machinery: `syncSlotDispatch` sets the alarm to "now" for the native upload step. Posts waiting for approval are not uploaded. The account outcome stores `native: { network, remoteId, publishAt, syncedVersion }`.
- **Mixed posts.** A post going to YouTube and Instagram is scheduled natively on YouTube and keeps its alarm for Instagram. The alarm is only skipped when every account is native.
- **Edits.** A change of time or text calls the network's update (YouTube `videos.update` with the full snippet, because omitted snippet fields are cleared; Fanvue `PATCH`). A change of the video file deletes the scheduled item and uploads again. Each change bumps `syncedVersion` once the network confirms.
- **Deletes.** Deleting the post deletes the scheduled item on the network (YouTube `videos.delete`, Fanvue `DELETE`, Facebook `DELETE`).
- **When the API cannot do it** (Facebook edits today, or any update that the network refuses), the account is marked `out_of_sync` and the post detail shows a button per account: **"Cancel on <network> and schedule again"** (delete there, upload again with the new data) when the API can delete, or **"Open on <network> to edit"** (link to that item) when it cannot. Nothing is changed silently.
- **Freeze before publish.** Edits within 2 minutes of the publish time, or after it, are refused for native accounts with a clear message, so the app and the network cannot disagree at the last moment.
- **Access check before publish.** Today a slot is expired if the owner's access lapsed. With native scheduling the network would publish anyway, so the slot's alarm also fires 15 minutes before `publishAt`: if `access_until` has passed, the scheduled items are deleted on the networks and the slot expires.
- **Confirm after publish.** The network publishes without telling us. The slot's alarm fires about 5 minutes after `publishAt` to read the item's status (YouTube `videos.list` status, Fanvue post, Facebook video), record the public URL and set the slot to `published` or `failed`. Up to 3 checks with backoff, then the account is marked `unknown` with a link to check.
- **Facebook window.** A Facebook video more than 6 months ahead, or a feed post more than 30 days ahead, uses the alarm for that account.

## Migration plan

1. Ship the dispatcher abstraction with `interval` as default. No behaviour change.
2. Add the migration (columns, index, `claim_publish_slot`, `expire_inactive_slot`, `user_profiles.activity_hook_at`, a new `post_metrics_latest` table, one row per post and account with `fetched_at`, the `post_metrics` window constraint allowing `3d`, `scheduled_posts.dispatch_hops`), `syncSlotDispatch`, the publish, expire-media, refresh-token and collect-metrics handlers and `onUserActivity` behind `PUBLISH_DISPATCH=wakeup`. Add `apps/wakeup` (Worker, Durable Object, Wrangler config, its own tests).
3. Metrics change (live count, `3d` in place of `24h`, per-user daily alarm, YouTube chart from Analytics; experiments and MCP contracts updated). Streaming and resumable uploads per network; remove the `/tmp` spool; async direct publish for MCP.
4. Vercel preview with **its own Supabase project and test accounts** (never the production database, or the tests would publish for real), plus a separate Worker for preview (`wrangler deploy --env preview`) whose `VERCEL_ORIGIN` is the preview URL; configure Deployment Protection bypass for its requests. Run the full test plan there.
5. Cutover: set the Worker's `VERCEL_ORIGIN` to the project's Vercel production hostname, not the custom domain, so fires during DNS propagation never reach the VPS. Set `SCHEDULER_ENABLED=false` on the VPS, deploy the Worker and Vercel with `wakeup`, move DNS, then run a one-off script (`scripts/backfill-dispatch.ts`) that sets the alarm for every `ready` and `publishing` slot, every pending upload expiry, every row with `media_expires_at` set, and every connected Instagram / Threads token, and one metrics alarm per user with pending marks. Run it again once DNS has settled, for slots created on the VPS during the switch. Check that `cron.job` is empty in production (old `pg_cron` jobs from migrations 004 and 025 were unscheduled later) and drop `pg_cron` / `pg_net` if unused. The claim RPC makes a short overlap safe, but only one dispatcher should be active.
   Before cutover, check the Supabase plan: a Free project pauses after about 7 days without activity, and today the 60 s tick keeps it awake. On Free, either move to a paid plan or accept that a quiet week pauses it.
6. Watch one week (Worker and Durable Object daily requests, function durations, Hobby usage, overdue `ready` slots), then decommission the VPS (it is deployed by `deploy.sh` on the host; `deploy.yml` only runs migrations, and that job stays) and the `apps/mcp` container.

## Test plan

Every change ships with tests (AGENTS.md). Unit tests use fakes for the wake-up client and storage; the Worker is tested with Wrangler's local runtime (`@cloudflare/vitest-pool-workers`), including alarms; integration tests use the local Supabase action in CI.

Dispatcher (`syncSlotDispatch`):
- [ ] New ready slot due in 10 min → alarm for `slot:<id>` set at `slot_at` with the new `dispatch_version`; `dispatch_set_at` stored.
- [ ] Slot moved later / earlier → the same alarm moves; no second alarm exists for that slot.
- [ ] Two edits racing → the alarm ends at the time of the higher version, even if the lower one reaches the Worker last.
- [ ] Slot deleted, cancelled, rejected or set to `awaiting_approval` → alarm deleted; a failed delete does not fail the write.
- [ ] Approve of a held post → alarm at `max(slot_at, now)`.
- [ ] Retry from the UI → alarm at `publish_not_before`.
- [ ] Slot a year ahead → alarm set and fires on a forced clock in the Worker test; on preview, confirm the alarm is listed.
- [ ] Worker unreachable → write still commits, `dispatch_set_at` null, error logged once, post detail shows "not scheduled".
- [ ] Lint fails when a new path writes `status` / `slot_at` / `publish_not_before` without dispatch sync or exemption; deleting the sync call makes the lint fail.

Publish handler:
- [ ] Missing or bad signature → 401, nothing claimed.
- [ ] Stale fire (slot edited, deleted, already published) → 200 no-op; not yet due or lower version → 200 and the alarm is set again at the right time.
- [ ] Same fire delivered twice concurrently → exactly one claim, one publish per account (claim RPC + publish ledger).
- [ ] Budget exhausted with accounts pending → outcomes persisted, alarm set for now as a continuation, finished accounts not re-published.
- [ ] Transient failure → alarm at 30 s, 120 s, 600 s; then `retries_exhausted`.
- [ ] `publish_in_progress` → re-checks at 60 s, 2, 4, 8, 16 min, then fails.
- [ ] Budget runs out 12 times in a row → remaining accounts fail with a clear message; no 13th alarm.
- [ ] Binding read fails 4 times → slot fails after the third retry, no endless deferral.
- [ ] A provider call that hangs is aborted at the deadline; the invocation records its outcome before 300 s.
- [ ] Ledger row expired while `in_progress`: network that can be checked → checked and recorded, no second post; network that cannot → `publish_unknown`, owner asked, no second post.
- [ ] `publishing` slot with an expired lease and no alarm → re-armed on the owner's next activity.
- [ ] Invocation killed mid-publish → watchdog alarm at lease expiry resumes; no duplicate post.
- [ ] Infra error before claim → 5xx; invalid payload → 400; signature older than 5 min → 401.
- [ ] `access_until` in the past → not claimed, slot set to `expired` by `expire_inactive_slot`, media cleaned up once.
- [ ] Instagram / Threads token near expiry (alarm missed) → refreshed before the publish call as a safety net; unauthorized refresh → `notifyAccountBreak`, outcome recorded.

`claim_publish_slot` (local Supabase):
- [ ] Two concurrent claims of one slot → one wins.
- [ ] Respects `publish_not_before`, `status`, `access_until`; `resumed` set for `publishing`.

No schedules:
- [ ] In `wakeup` mode `vercel.json` has no `crons` key and `apps/wakeup/wrangler.toml` has no `[triggers] crons` (test asserts both).

Wake-up Worker (`apps/wakeup`):
- [ ] `PUT` without or with a wrong token → 401, no alarm.
- [ ] `PUT` sets the alarm; a second `PUT` replaces it; a `PUT` with a lower version is ignored; `DELETE` removes it.
- [ ] Alarm fires → one signed `POST` to the configured origin and route; signature verifies on the Vercel side; storage cleared after 2xx only if the version did not change meanwhile.
- [ ] Vercel answers 500 or is unreachable → next alarm at 30 s, 2 min, 10 min, 30 min, 2 h, 6 h, then stops and logs; the built-in retry is never used (handler never throws).
- [ ] Vercel answers 400 → no retry.
- [ ] A key or body can never change the target origin.
- [ ] CPU per invocation stays under 10 ms (measured in the local runtime).

Metrics:
- [ ] Post published → the user's metrics alarm is set to its 3-day mark (or kept if an earlier mark is pending); no alarm per post.
- [ ] Ten posts whose marks fall on the same day → one fire collects all ten.
- [ ] Two fires never less than 24 h apart, even when marks are hours apart.
- [ ] Fire collects `3d`, `7d` and `28d` snapshots only for posts past the mark with no snapshot yet; a second delivery of the same fire writes nothing new.
- [ ] No pending marks left → alarm deleted; a user with no recent posts has no alarm.
- [ ] Missed mark (alarm lost) → collected at the next fire with its real age stored.
- [ ] Budget runs out → remaining posts collected at the next fire, not lost.
- [ ] Window check constraint on `post_metrics` accepts `3d`.
- [ ] Opening a post or metrics page with a live reading older than 1 h → counts read from the network and stored in `post_metrics_latest`; younger → no network call; two at once → one network call; more than 50 posts → 50 refreshed within 45 s.
- [ ] YouTube chart from the Analytics daily series, cached; Analytics error → counts still shown.
- [ ] Prompt experiments and MCP `compare_prompts` / post metrics accept `3d`, `7d`, `28d` and refuse `24h`.
- [ ] "Last 24h" view shows YouTube only; persona memory still gets views, likes and comments.
- [ ] Nothing writes `post_metrics_daily` (lint or grep test), before the drop migration.

Token refresh alarm:
- [ ] Connecting an Instagram / Threads account → alarm at expiry minus 10 days; a refresh moves it to the new expiry minus 10 days.
- [ ] Fire for an account already refreshed, disconnected or deleted → no provider call; disconnect deletes the alarm.
- [ ] Unauthorized refresh → `notifyAccountBreak`, no further alarm.

Blind review fixes:
- [ ] Worker: a `PUT` that arrives while a fire is waiting on Vercel survives the fire's 2xx (stored payload and alarm kept); the clear never calls `deleteAlarm()`.
- [ ] Publish handler answers `202` right after the claim and the work completes in `after()`; a fire waits only for the claim.
- [ ] Row locked by another writer → `503`, Worker retries at 30 s, the post still goes out.
- [ ] A processing check or resumable upload spanning 3 invocations keeps the ledger claim (renewed each hop); no re-claim, no `publish_unknown`, one post.
- [ ] `/api/videos/publish-by-id` returns a slot id within a second; the post is published by the alarm.
- [ ] Native account: the upload step and the checks 15 min before and 5 min after are claimed at their own times before and after `slot_at`; the slot's alarm is always at the earliest pending account event.
- [ ] `retain_slot_media`, `retry_failed_slot` and `keepScheduledUpload` each move the expiry alarm; the lint fails on a new unsynced write of `expires_at` or `media_expires_at`.
- [ ] Persona photos from the web (`POST` / `PATCH /api/persona`) go by signed upload; the persona cleanup in `after()` completes.
- [ ] Activity hook runs from `requireSupabaseSession` after client-side navigation.

User-activity hook:
- [ ] Opening a signed-in page and making an MCP call each call `onUserActivity`; anonymous pages do not.
- [ ] Two calls within `ACTIVITY_HOOK_MIN_INTERVAL` (two tabs, a busy agent, two instances) → the work runs once (atomic claim).
- [ ] Response time of the page / MCP call is not affected (work runs in `after()`); a failure inside the hook is logged and never fails the request.
- [ ] Overdue `ready` slot, one with no confirmed alarm, or a `publishing` slot with an expired lease → alarm set on activity; slot with a future confirmed alarm → left alone.
- [ ] Account with no confirmed token alarm → alarm set on activity; account with one → left alone.

Upload expiry alarms:
- [ ] Creating a video upload → one alarm at `expires_at`; when it fires on an unused, expired upload → object and row deleted.
- [ ] Upload completed or consumed before expiry → fire is a no-op.
- [ ] `media_expires_at` set, then moved later → the same alarm moves; the image is deleted only at the latest time.
- [ ] Upload attached to a live slot at expiry → kept, alarm moved to the new expiry, no delete.
- [ ] Failed slot media → deleted 7 days after the failure.
- [ ] Bad signature → 401; duplicate delivery → deleted once.

Media and limits:
- [ ] No function on the publish path writes to `/tmp` (assert `spoolToMediaFile` unused; test with a read-only tmpdir); a 200 MB video publishes within the function's memory.
- [ ] Signed upload link without auth, with another user's token or over the rate limit → refused.
- [ ] The link only works for its own key: `PUT` to another key, a `GET`, a `DELETE` or a list with it → refused by R2; `PUT` with another content type → refused.
- [ ] The link refuses after it expires (test with a short TTL).
- [ ] `complete` with a file over the limit for its kind, or whose first bytes are not the allowed type → refused and the object deleted.
- [ ] Anonymous `GET` on the bucket and on an uploaded key → refused.
- [ ] No signed URL appears in logs or in `publish_outcomes`.
- [ ] MCP stdio `from_file` publishes a 200 MB video via signed upload; a 10 MB persona photo and an 8 MB `publish-existing` image go by signed upload; nothing larger than 4.5 MB hits a function.
- [ ] Upload session URIs never appear in logs or API responses.

Startup and state:
- [ ] `wakeup` mode: no interval scheduler, no Discord "scheduler started", no schema drift on cold start.
- [ ] Rate limit holds across two instances (shared store).
- [ ] On Vercel (`VERCEL=1`) without `PUBLISH_DISPATCH=wakeup` the app refuses to start; no `setInterval` is ever created there.
- [ ] Mails, Discord posts, reconnect marks, R2 cleanups and PostHog events started at the end of a request all complete (test with `after()` and a function that returns at once).
- [ ] No 10 min ledger heartbeat in `wakeup` mode.
- [ ] `interval` mode: current scheduler tests pass unchanged; `selfhost` CI passes.

Remote MCP:
- [ ] On the Vercel preview, an MCP client connects to `/mcp` with OAuth, lists tools and runs one tool of each kind; no request reaches the `apps/mcp` container.
- [ ] Wrong origin → 403; missing or bad token → 401 with the protected-resource metadata; per-user limit holds across instances.
- [ ] An installed MCP older than `REQUIRED_MCP_VERSION` is refused by the version gate on every call, including metrics with `window` and direct publish; the new version works end to end.

Native scheduling (YouTube, Fanvue, Facebook):
- [ ] New YouTube post 3 days ahead → uploaded now as private with `publishAt`; no publish alarm for that account; slot shows "scheduled on YouTube".
- [ ] Change time → `videos.update` with the new `publishAt` and `privacyStatus=private`; title, description and tags unchanged on YouTube (full snippet sent).
- [ ] Change title / description / tags → updated on YouTube; thumbnail change → `thumbnails.set`.
- [ ] Replace the video file → old video deleted, new one uploaded with the same `publishAt`.
- [ ] Delete the post → `videos.delete`; YouTube no longer lists it.
- [ ] Fanvue: create with `publishAt`, change it with `PATCH`, delete with `DELETE`; scheduled post never visible before its time.
- [ ] Facebook video inside 6 months → scheduled natively; 7 months ahead → alarm path; photo → alarm path.
- [ ] Facebook edit refused by the API → account `out_of_sync`, button shown, nothing else changed.
- [ ] Network refuses an update or delete → button shown with the right action; pressing "Cancel and schedule again" deletes and re-uploads once.
- [ ] Edit within 2 minutes of `publishAt` → refused with a clear message.
- [ ] Owner's access lapses before `publishAt` → check 15 min before deletes the scheduled items; nothing is published.
- [ ] After `publishAt` → confirm check records the public URL and sets `published`; network shows it failed → `failed`; no answer after 3 checks → `unknown` with a link.
- [ ] Post going to YouTube and Instagram → YouTube native, Instagram by alarm, both recorded on the same slot.
- [ ] Post waiting for approval → nothing uploaded until approved.

Per network, on a Vercel Hobby preview with real test accounts. For each: posted exactly once at the scheduled minute (within 60 s), outcome and URL recorded, partial failure on one account does not block others, a forced transient error retries, every invocation under 300 s (log durations), no `/tmp` writes.

| Network | Media cases | Extra acceptance |
|---|---|---|
| Instagram | image, reel video | container id stored, status re-checked by alarms with backoff, capped |
| Threads | text, image, video | URL ingest, no bytes through the function; container status re-checked by alarms, no 300 s poll |
| Facebook | page image, page video | URL ingest; video scheduled natively inside 6 months; image by alarm |
| YouTube | 200 MB video, thumbnail, tags, privacy | scheduled natively at creation; upload spans 2+ invocations via resumable session; thumbnail applied; published at `publishAt` and confirmed |
| LinkedIn | video (member and org) | multipart parts resumed across invocations, finalize once |
| Bluesky | image, video | largest allowed video fits one invocation; video job re-checked by alarms |
| Pinterest | image, video, board required | board validation still fails fast; media status re-checked by alarms |
| Telegram | photo, video | document the Bot API size limit that applies |
| 3Speak | video | tus resumes from server offset after an invocation ends |
| Rumble | video | largest allowed video fits one invocation, else documented limit |
| Fanvue | image, video | scheduled natively with `publishAt`; media status polling via alarms, not a blocking loop |

Load and quota:
- [ ] 50 posts scheduled for the same minute → all published, no duplicates, no 429 cascade.
- [ ] One day on the preview: Worker and Durable Object requests and rows written counted from the Cloudflare dashboard, well under 100,000/day for expected volume. Expected per post: about 2 requests per set or move, 1 per fire (publish, watchdog, retries, re-checks); per upload: about 3; per user: at most 1 metrics fire a day; per account: 1 token fire every token life; user activity: 0. Durable Object duration (GB-s) recorded too, well under 13,000/day.
- [ ] Hobby usage (invocations, Active CPU, provisioned memory, origin transfer) recorded for that day.

## Acceptance criteria

- [ ] On Vercel with `PUBLISH_DISPATCH=wakeup` there is no `setInterval` and no per-minute trigger; each post is published by its own alarm within 60 s of `slot_at`.
- [ ] Edit, delete, approve and retry all reschedule or cancel correctly; stale fires are no-ops.
- [ ] Retries, `publish_in_progress` re-checks and crash recovery work without a tick.
- [ ] No cron exists on Vercel or in the Worker, and no alarm re-arms itself without a pending item. The live count is read when asked for (rate limited per post); 3/7/28 day snapshots come from at most one alarm per user per day, which exists only while that user has a pending mark; each token is refreshed by its own alarm; expired media is deleted by one alarm per item. Scheduled GitHub workflows (`ci-health`, `codeql`, `dependency-audit`, `release-mcp`, `stale-cleanup`, `workflow-quality`) are out of scope: they run on GitHub and never call the app.
- [ ] No request body over 4.5 MB reaches a function; no publish path uses `/tmp`; every invocation fits in 300 s.
- [ ] All networks in the table pass their acceptance row.
- [ ] Rate limits and outage alerts work across instances.
- [ ] Self-host (`interval`) unchanged and green.
- [ ] Every chain that sets its own next alarm has a stored limit and a test that it ends.
- [ ] No post goes out twice after an invocation is killed at any point.
- [ ] On Vercel the remote MCP is the web `/mcp` route; the `apps/mcp` container and the VPS are gone.
- [ ] YouTube, Fanvue and Facebook (inside its window) are scheduled on the network; edits and deletes reach the network, or the post shows the action button; nothing is published after the owner's access lapsed.

## Decided (owner, 2026-12-10 and 2026-12-11)

- Vercel Hobby for the app: post-engineer is a free, open-source hobby project with nothing paid, so it fits Hobby's personal, non-commercial terms. If it ever starts charging, it moves to Pro, which needs no code change because the design stays within Hobby limits.
- Cloudflare Durable Object alarms for the wake-up (not QStash); moving the whole app to Cloudflare is postponed.
- No cron, no tick, no periodic job anywhere on our side.
- Metrics: live current count on every network; snapshots at 3, 7 and 28 days (24h dropped), collected by at most one alarm per user per day; YouTube growth chart from YouTube Analytics.
- Native scheduling on YouTube, Facebook (inside its window) and Fanvue; alarm for the rest; edits and deletes go to the network or show an action button.
- Remote MCP stays, served by the web `/mcp` route on Vercel; the `apps/mcp` container is retired.
- MCP contract (owner accepted): direct publish becomes asynchronous (the tool returns the slot id at once and the agent checks its status later), and `window` in the metrics tools and `compare_prompts` takes `3d` / `7d` / `28d`. The MCP is in beta, so old installed versions may break: no compatibility period, `REQUIRED_MCP_VERSION` is raised and the existing version gate refuses older clients.
- Facebook edits and deletes of scheduled items: the action button, until the preview test shows the API can do them.
- Browser refresh (60 s refetch while a page is open) and the `release-mcp` GitHub Action stay; neither runs on our servers.
- Cloudflare Workers Free plan; check the first week's numbers.
- The first reviewer's fixes (sections 4a, 4b, 4c, 8, 9 and the migration order) and the blind review's fixes (version-safe clear and `202` in sections 1b and 3, ledger renewal across hops in section 4, `publish-by-id` in section 7, per-account next event in section 2, token alarm in section 6, memory phase 1 in section 7, and the minor points) are part of this issue.
- Token refresh by one alarm per account, 10 days before expiry.

## Open question (owner to decide)

1. **Recovery that waits for the owner.** A wake-up that never lands (Cloudflare incident, or the site down for more than about 9 h) or a `publishing` slot whose watchdog was lost is only repaired when the owner next opens the site or uses the MCP. *Recommendation:* accept it. The alternative, a periodic check, is what this issue removes. Measure overdue slots in the first week (migration step 6) and revisit only if any appear.

