export interface DispatchState {
  status: string | null;
  slotAt: string | null;
  publishNotBefore: string | null;
  outcomes: readonly unknown[];
}

const LIVE_STATUSES: readonly string[] = ['ready', 'publishing'];
const FINISHED_STATUSES: readonly string[] = ['published', 'failed'];
const TIME_PREFIX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function timeOf(value: unknown): number | null {
  if (typeof value !== 'string' || !TIME_PREFIX.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

interface PendingEvents {
  alarmCounts: boolean;
  next: number | null;
}

function pendingEvents(outcomes: readonly unknown[]): PendingEvents {
  const found: PendingEvents = { alarmCounts: false, next: null };
  for (const value of outcomes) {
    const row = recordOf(value);
    if (row === null) continue;
    if (FINISHED_STATUSES.includes(typeof row.status === 'string' ? row.status : '')) continue;
    if (recordOf(row.native) === null) found.alarmCounts = true;
    const next = timeOf(row.nextEventAt);
    if (next === null) continue;
    if (found.next === null || next < found.next) found.next = next;
  }
  return found;
}

function latest(values: readonly (number | null)[]): number | null {
  let found: number | null = null;
  for (const value of values) {
    if (value === null) continue;
    if (found === null || value > found) found = value;
  }
  return found;
}

function earliest(values: readonly (number | null)[]): number | null {
  let found: number | null = null;
  for (const value of values) {
    if (value === null) continue;
    if (found === null || value < found) found = value;
  }
  return found;
}

export function dispatchAtOf(state: DispatchState): Date | null {
  if (state.status === null || !LIVE_STATUSES.includes(state.status)) return null;
  const slotAt = timeOf(state.slotAt);
  const lease = timeOf(state.publishNotBefore);
  const floor = latest([slotAt, lease ?? slotAt]);
  const events = pendingEvents(state.outcomes);
  const event = earliest([events.alarmCounts ? floor : null, events.next]);
  const at = latest([event, lease]);
  return at === null ? null : new Date(at);
}
