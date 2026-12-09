import { describe, expect, it } from 'vitest';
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
  reachableStatusesFrom,
  statusSources,
  statusTargets,
  type SlotStatus,
} from '@/lib/contracts/slot-lifecycle';
import { ListPostsResponseSchema, RANGE_STATUSES } from '@/lib/contracts/schedule';
import { SCHEDULED_POST_STATUSES } from '@/lib/schedule-status';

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
    expect([...RANGE_STATUSES]).toEqual([...SLOT_STATUSES]);
  });

  it('is the list the client types against', () => {
    expect([...SCHEDULED_POST_STATUSES]).toEqual([...SLOT_STATUSES]);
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

  it('answers false for a status the machine does not know', () => {
    expect(canStartOperation('approve', 'nonsense')).toBe(false);
    expect(canStartOperation('replaceMedia', '')).toBe(false);
  });

  it('reports the next states for a slot that guessed wrong', () => {
    expect(reachableStatusesFrom('awaiting_approval')).toEqual([
      'ready',
      'publishing',
      'failed',
      'expired',
      'cancelled',
    ]);
    expect(reachableStatusesFrom('nonsense')).toEqual([]);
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
