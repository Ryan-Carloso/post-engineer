import type { SupabaseClient } from '@supabase/supabase-js';
import type { AlarmDeps, AlarmSyncResult } from '@/lib/dispatch/alarm-sync';
import { createSlotDispatchStore } from '@/lib/dispatch/dispatch';
import { createNativeSeedStore } from '@/lib/native/seed-wiring';
import { seedNativeSlotWith } from '@/lib/native/seed';
import { syncMediaExpiryWith } from '@/lib/dispatch/media-expiry';
import { syncMetricsAlarmWith, type MetricsAlarmResult } from '@/lib/dispatch/metrics-dispatch';
import { syncSlotDispatchWith, type SlotDispatchResult } from '@/lib/dispatch/slot-dispatch';
import { syncTokenAlarmWith } from '@/lib/dispatch/token-alarm';
import { createMetricsAlarmStore } from '@/lib/metrics/metrics-alarm';
import { TOKEN_REFRESH_PROVIDERS } from '@/lib/contracts/providers';

export const BACKFILL_PHASES = ['slots', 'uploads', 'slotImages', 'tokens', 'metrics'] as const;
type BackfillPhase = (typeof BACKFILL_PHASES)[number];

interface BackfillCounts {
  found: number;
  scheduled: number;
  cleared: number;
  failed: number;
}

export type BackfillReport = Record<BackfillPhase, BackfillCounts>;

export interface BackfillOptions {
  dryRun: boolean;
  batchSize: number;
}

export type BackfillDeps = AlarmDeps & { log: (line: string) => void };

type Row = Record<string, unknown>;
type PageQuery = (afterId: string, limit: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
type Outcome = SlotDispatchResult | MetricsAlarmResult | AlarmSyncResult;

const FIRST_ID = '00000000-0000-0000-0000-000000000000';
const METRICS_LOOKBACK_MS = (672 + 72) * 60 * 60 * 1000;
const UPLOAD_ALARM_STATUSES = ['pending', 'ready'];

function emptyCounts(): BackfillCounts {
  return { found: 0, scheduled: 0, cleared: 0, failed: 0 };
}

function tally(counts: BackfillCounts, outcome: Outcome): void {
  if (outcome === 'scheduled') counts.scheduled += 1;
  else if (outcome === 'failed') counts.failed += 1;
  else counts.cleared += 1;
}

function text(row: Row, column: string): string | null {
  const value = row[column];
  return typeof value === 'string' ? value : null;
}

async function* pages(query: PageQuery, batchSize: number, phase: BackfillPhase): AsyncGenerator<Row[]> {
  let afterId = FIRST_ID;
  for (;;) {
    const { data, error } = await query(afterId, batchSize);
    if (error) throw new Error(`${phase} backfill read failed: ${error.message}`);
    const rows = Array.isArray(data) ? (data as Row[]) : [];
    if (rows.length === 0) return;
    yield rows;
    const last = text(rows[rows.length - 1] ?? {}, 'id');
    if (rows.length < batchSize || last === null) return;
    afterId = last;
  }
}

async function runPhase(
  deps: BackfillDeps,
  options: BackfillOptions,
  phase: BackfillPhase,
  batches: AsyncIterable<Row[]> | Iterable<Row[]>,
  sync: (row: Row) => Promise<Outcome>,
): Promise<BackfillCounts> {
  const counts = emptyCounts();
  for await (const rows of batches) {
    counts.found += rows.length;
    if (options.dryRun) continue;
    const outcomes = await Promise.all(rows.map(sync));
    for (const outcome of outcomes) tally(counts, outcome);
    deps.log(`${phase}: ${counts.found} done so far`);
  }
  return counts;
}

type Filterable = ReturnType<ReturnType<typeof byId>>;

function byId(supabase: SupabaseClient, table: string, columns: string) {
  return (afterId: string, limit: number) => supabase.from(table).select(columns).gt('id', afterId).order('id').limit(limit);
}

async function metricsUsers(deps: BackfillDeps, options: BackfillOptions): Promise<string[]> {
  const since = new Date(deps.clock().getTime() - METRICS_LOOKBACK_MS).toISOString();
  const users = new Set<string>();
  const query: PageQuery = (afterId, limit) =>
    byId(deps.supabase, 'scheduled_posts', 'id, user_id')(afterId, limit)
      .eq('status', 'published')
      .gt('published_at', since);
  for await (const rows of pages(query, options.batchSize, 'metrics')) {
    for (const row of rows) {
      const userId = text(row, 'user_id');
      if (userId !== null) users.add(userId);
    }
  }
  return [...users].sort();
}

async function runMetrics(deps: BackfillDeps, options: BackfillOptions): Promise<BackfillCounts> {
  const users = await metricsUsers(deps, options);
  const alarmDeps = { store: createMetricsAlarmStore(deps.supabase), wakeup: deps.wakeup, clock: deps.clock, logger: deps.logger };
  const batches: Row[][] = [];
  for (let start = 0; start < users.length; start += options.batchSize) {
    batches.push(users.slice(start, start + options.batchSize).map((id) => ({ id })));
  }
  return runPhase(deps, options, 'metrics', batches, (row) => syncMetricsAlarmWith(alarmDeps, String(row.id)));
}

async function seedNativeSlot(deps: BackfillDeps, native: ReturnType<typeof createNativeSeedStore>, slotId: string): Promise<void> {
  try {
    await seedNativeSlotWith({ store: native, clock: deps.clock }, slotId);
  } catch (error) {
    deps.log(`slots: native upload step not seeded for ${slotId}: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}

export async function runDispatchBackfill(deps: BackfillDeps, options: BackfillOptions): Promise<BackfillReport> {
  const { supabase } = deps;
  const read = (phase: BackfillPhase, table: string, columns: string, narrow: (query: Filterable) => Filterable) =>
    pages((afterId, limit) => narrow(byId(supabase, table, columns)(afterId, limit)), options.batchSize, phase);
  const slotDeps = { store: createSlotDispatchStore(supabase), wakeup: deps.wakeup, clock: deps.clock, logger: deps.logger };
  const native = createNativeSeedStore(supabase);

  const slots = await runPhase(
    deps,
    options,
    'slots',
    read('slots', 'scheduled_posts', 'id', (query) => query.in('status', ['ready', 'publishing'])),
    async (row) => {
      await seedNativeSlot(deps, native, String(row.id));
      return syncSlotDispatchWith(slotDeps, String(row.id));
    },
  );
  const uploads = await runPhase(
    deps,
    options,
    'uploads',
    read('uploads', 'video_uploads', 'id, expires_at', (query) =>
      query.in('status', UPLOAD_ALARM_STATUSES).not('expires_at', 'is', null),
    ),
    (row) => syncMediaExpiryWith(deps, 'video_upload', String(row.id), text(row, 'expires_at')),
  );
  const slotImages = await runPhase(
    deps,
    options,
    'slotImages',
    read('slotImages', 'scheduled_posts', 'id, media_expires_at', (query) =>
      query.not('media_expires_at', 'is', null),
    ),
    (row) => syncMediaExpiryWith(deps, 'slot_image', String(row.id), text(row, 'media_expires_at')),
  );
  const tokens = await runPhase(
    deps,
    options,
    'tokens',
    read('tokens', 'social_accounts', 'id, provider, token_expires_at', (query) =>
      query.in('provider', [...TOKEN_REFRESH_PROVIDERS]).eq('needs_reconnect', false).not('token_expires_at', 'is', null),
    ),
    (row) => {
      const provider = text(row, 'provider');
      if (provider === null) {
        return Promise.reject(new Error(`tokens backfill row ${String(row.id)} is missing its provider`));
      }
      return syncTokenAlarmWith(deps, String(row.id), text(row, 'token_expires_at'), provider);
    },
  );
  const metrics = await runMetrics(deps, options);
  return { slots, uploads, slotImages, tokens, metrics };
}

export function backfillFailed(report: BackfillReport): boolean {
  return BACKFILL_PHASES.some((phase) => report[phase].failed > 0);
}
