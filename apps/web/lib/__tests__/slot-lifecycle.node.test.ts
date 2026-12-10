import { describe, expect, expectTypeOf, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import {
  SLOT_LIFECYCLE,
  SLOT_MUTABLE_STATUSES,
  SLOT_STATUSES,
  canStartOperation,
  isSlotMutable,
  isSlotStatus,
  reachableByOperation,
  statusSources,
  statusTargets,
  type SlotStatus,
} from '@/lib/contracts/slot-lifecycle';
import { ListPostsInRangeResponseSchema, ListPostsResponseSchema, RANGE_STATUSES } from '@/lib/contracts/schedule';
import { SCHEDULED_POST_STATUSES } from '@/lib/schedule-status';
import { LIVE_UPLOAD_SLOT_STATUSES } from '@/lib/videos/scheduled-upload-slots';
import { CANCELLABLE_SLOT_STATUSES } from '@/app/api/schedule/cancel-slots';

const root = findRepoRoot(import.meta.url);
const migration = readFileSync(
  join(root, 'supabase', 'migrations', '096_scheduled-posts-status-check.sql'),
  'utf8',
);

function constraintStatuses(): string[] {
  const marker = 'status in (';
  const body = migration.slice(migration.indexOf(marker) + marker.length);
  return [...body.slice(0, body.indexOf(')')).matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
}

function slot(status: SlotStatus) {
  return {
    id: 'slot-1',
    slot_at: '2030-01-01T09:00:00.000Z',
    status,
    title: 'A title',
    error: null,
    published_at: null,
    schedule_id: 'schedule-1',
    postUrl: null,
  };
}

describe('slot status list has one source', () => {
  it('matches the database check constraint exactly', () => {
    expect([...constraintStatuses()].sort()).toEqual([...SLOT_STATUSES].sort());
  });

  it('is the list the calendar range queries by', () => {
    expect(RANGE_STATUSES).toBe(SLOT_STATUSES);
  });

  it('is the list the client types against', () => {
    expect(SCHEDULED_POST_STATUSES).toBe(SLOT_STATUSES);
  });

  it('admits every status through the posts response contract', () => {
    for (const status of SLOT_STATUSES) {
      const parsed = ListPostsResponseSchema.safeParse({
        success: true,
        upcoming: [slot(status)],
        recent: [],
        hasAnyPost: true,
        awaitingCount: 0,
      });
      expect(parsed.success).toBe(true);
    }
  });

  it('admits the generating status the constraint allows', () => {
    const parsed = ListPostsResponseSchema.safeParse({
      success: true,
      upcoming: [slot('generating')],
      recent: [],
      hasAnyPost: true,
      awaitingCount: 0,
    });
    expect(parsed.success).toBe(true);
    expect(RANGE_STATUSES).toContain('generating');
  });

  it('admits a generating slot through the range response the calendar reads', () => {
    const parsed = ListPostsInRangeResponseSchema.safeParse({
      success: true,
      slots: [slot('generating')],
      truncated: false,
    });
    expect(parsed.success).toBe(true);
  });

  it('refuses a status the machine does not declare', () => {
    const undeclared = { ...slot('ready'), status: 'nonsense' };
    const posts = ListPostsResponseSchema.safeParse({
      success: true,
      upcoming: [undeclared],
      recent: [],
      hasAnyPost: true,
      awaitingCount: 0,
    });
    const range = ListPostsInRangeResponseSchema.safeParse({
      success: true,
      slots: [undeclared],
      truncated: false,
    });
    expect(posts.success).toBe(false);
    expect(range.success).toBe(false);
  });
});

describe('slot lifecycle', () => {
  it('starts pending and treats only cancellation as final', () => {
    expect(SLOT_LIFECYCLE.initial).toBe('pending');
    expect(SLOT_LIFECYCLE.terminals).toEqual(['cancelled']);
    expect(SLOT_LIFECYCLE.isTerminal('cancelled')).toBe(true);
  });

  it('keeps a cancelled slot cancelled', () => {
    expect(SLOT_LIFECYCLE.nextStates('cancelled')).toEqual([]);
    for (const status of SLOT_STATUSES) {
      expect(SLOT_LIFECYCLE.canTransition('cancelled', status)).toBe(false);
    }
  });

  it('publishes only through publishing, never straight from ready', () => {
    expect(SLOT_LIFECYCLE.canTransition('ready', 'published')).toBe(false);
    expect(SLOT_LIFECYCLE.canTransition('awaiting_approval', 'published')).toBe(false);
    expect(SLOT_LIFECYCLE.canTransition('ready', 'publishing')).toBe(true);
    expect(SLOT_LIFECYCLE.canTransition('publishing', 'published')).toBe(true);
  });

  it('lets a held publish return to review when nothing was published', () => {
    expect(SLOT_LIFECYCLE.canTransition('publishing', 'awaiting_approval')).toBe(true);
  });

  it('lets a failed or expired slot be revived with fresh media', () => {
    expect(SLOT_LIFECYCLE.canTransition('failed', 'ready')).toBe(true);
    expect(SLOT_LIFECYCLE.canTransition('expired', 'ready')).toBe(true);
    expect(SLOT_LIFECYCLE.canTransition('published', 'ready')).toBe(true);
  });

  it('refuses a move backwards out of publishing into ready', () => {
    expect(SLOT_LIFECYCLE.canTransition('publishing', 'ready')).toBe(false);
  });

  it('names the states that can reach publishing', () => {
    expect(SLOT_LIFECYCLE.previousStates('publishing')).toEqual(['ready', 'awaiting_approval']);
    expect(SLOT_LIFECYCLE.previousStates('published')).toEqual(['publishing']);
  });
});

describe('slot operations', () => {
  it('guards approval on exactly the awaiting-approval state', () => {
    expect(statusSources('approve')).toEqual(['awaiting_approval']);
    expect(statusSources('reject')).toEqual(['awaiting_approval']);
    expect(statusSources('approveHeld')).toEqual(['awaiting_approval']);
  });

  it('guards a publish attempt on the publishing state', () => {
    expect(statusSources('finishPublish')).toEqual(['publishing']);
    expect(statusSources('releaseHeld')).toEqual(['publishing']);
  });

  it('answers the outcomes each operation can produce', () => {
    expect(statusTargets('approve')).toEqual(['ready']);
    expect(statusTargets('reject')).toEqual(['cancelled']);
    expect(statusTargets('retry')).toEqual(['ready']);
    expect(statusTargets('finishPublish')).toEqual(['published', 'failed']);
  });

  it('lets only failed and expired slots take new media', () => {
    expect(canStartOperation('replaceMedia', 'failed')).toBe(true);
    expect(canStartOperation('replaceMedia', 'expired')).toBe(true);
    expect(canStartOperation('replaceMedia', 'ready')).toBe(false);
    expect(canStartOperation('replaceMedia', 'publishing')).toBe(false);
  });

  it('narrows to the statuses one operation accepts, not to every status', () => {
    const status: string = 'failed';
    if (canStartOperation('replaceMedia', status)) {
      expectTypeOf(status).toEqualTypeOf<'failed' | 'expired'>();
    }
  });

  it('answers false for a status the machine does not know', () => {
    expect(canStartOperation('approve', 'nonsense')).toBe(false);
    expect(canStartOperation('replaceMedia', '')).toBe(false);
  });

  it('reports only the states an operation can actually move it to', () => {
    expect(reachableByOperation('awaiting_approval')).toEqual(['ready', 'publishing', 'cancelled']);
    expect(reachableByOperation('ready')).toEqual(['publishing', 'expired']);
    expect(reachableByOperation('publishing')).toEqual(['published', 'failed', 'awaiting_approval']);
    expect(reachableByOperation('failed')).toEqual(['ready']);
    expect(reachableByOperation('published')).toEqual(['ready']);
    expect(reachableByOperation('generating')).toEqual([]);
    expect(reachableByOperation('pending')).toEqual([]);
    expect(reachableByOperation('nonsense')).toEqual([]);
  });

  it('recognises its own statuses and nothing else', () => {
    for (const status of SLOT_STATUSES) expect(isSlotStatus(status)).toBe(true);
    expect(isSlotStatus('paused')).toBe(false);
    expect(isSlotStatus(null)).toBe(false);
  });
});

describe('slot capabilities', () => {
  it('lets only a settled, unpublished slot be edited or deleted', () => {
    expect([...SLOT_MUTABLE_STATUSES]).toEqual(['ready', 'awaiting_approval', 'failed', 'expired']);
  });

  it('narrows to the mutable statuses, not to every status', () => {
    const status: string = 'ready';
    if (isSlotMutable(status)) {
      expectTypeOf(status).toEqualTypeOf<'ready' | 'awaiting_approval' | 'failed' | 'expired'>();
    }
  });

  it('refuses edits while a slot is in flight, published, or cancelled', () => {
    for (const status of ['pending', 'generating', 'publishing', 'published', 'cancelled'] as const) {
      expect(isSlotMutable(status)).toBe(false);
    }
  });

  it('accepts a status the machine does not know and answers false', () => {
    expect(isSlotMutable('nonsense')).toBe(false);
    expect(isSlotMutable('')).toBe(false);
  });

  it('never calls a mutable slot terminal', () => {
    for (const status of SLOT_MUTABLE_STATUSES) {
      expect(SLOT_LIFECYCLE.isTerminal(status)).toBe(false);
    }
  });

  it('always lets a mutable slot get back on the schedule', () => {
    for (const status of SLOT_MUTABLE_STATUSES) {
      const backOnSchedule = status === 'ready' || SLOT_LIFECYCLE.canTransition(status, 'ready');
      expect(backOnSchedule).toBe(true);
    }
  });
});

describe('the slot graph has no orphaned state', () => {
  it('reaches every declared status from the initial one', () => {
    const reached = new Set<SlotStatus>([SLOT_LIFECYCLE.initial]);
    const pending: SlotStatus[] = [SLOT_LIFECYCLE.initial];
    while (pending.length > 0) {
      const from = pending.shift() ?? SLOT_LIFECYCLE.initial;
      for (const to of SLOT_LIFECYCLE.nextStates(from)) {
        if (reached.has(to)) continue;
        reached.add(to);
        pending.push(to);
      }
    }
    expect([...reached].sort()).toEqual([...SLOT_STATUSES].sort());
  });

  it('gives every status other than the initial one an incoming edge', () => {
    for (const status of SLOT_STATUSES) {
      if (status === SLOT_LIFECYCLE.initial) continue;
      expect(SLOT_LIFECYCLE.previousStates(status).length, `incoming edge into ${status}`).toBeGreaterThan(0);
    }
  });
});

describe('hand-written slot status lists stay inside the machine', () => {
  it('filters live uploads only by statuses that exist', () => {
    const unknown = LIVE_UPLOAD_SLOT_STATUSES.filter(
      (status) => !(SLOT_STATUSES as readonly string[]).includes(status),
    );
    expect(unknown).toEqual([]);
  });

  it('cancels only slots whose status exists', () => {
    const unknown = CANCELLABLE_SLOT_STATUSES.filter(
      (status) => !(SLOT_STATUSES as readonly string[]).includes(status),
    );
    expect(unknown).toEqual([]);
  });
});
