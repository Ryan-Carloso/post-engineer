import { describe, expect, it } from 'vitest';
import {
  ACTIVE_POLL_INTERVAL_MS,
  DUE_SOON_WINDOW_MS,
  IDLE_POLL_INTERVAL_MS,
  PUBLISHING_POLL_INTERVAL_MS,
  postDetailPollInterval,
  scheduleRangePollInterval,
  scheduleStatusPollInterval,
} from '../polling';

const NOW = Date.parse('2030-06-01T12:00:00.000Z');
const iso = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString();
const statusWith = (slots: { status: string; slotAt: string }[]): number =>
  scheduleStatusPollInterval({ upcoming: slots }, NOW);

describe('scheduleStatusPollInterval and scheduleRangePollInterval', () => {
  it('poll idle while no slot is publishing or due soon', () => {
    expect(statusWith([])).toBe(IDLE_POLL_INTERVAL_MS);
    expect(statusWith([{ status: 'ready', slotAt: iso(15 * 60_000) }])).toBe(IDLE_POLL_INTERVAL_MS);
    expect(statusWith([{ status: 'awaiting_approval', slotAt: iso(0) }])).toBe(IDLE_POLL_INTERVAL_MS);
    expect(statusWith([{ status: 'published', slotAt: iso(-60_000) }])).toBe(IDLE_POLL_INTERVAL_MS);
    expect(statusWith([{ status: 'failed', slotAt: iso(-60_000) }])).toBe(IDLE_POLL_INTERVAL_MS);
    expect(scheduleStatusPollInterval(undefined, NOW)).toBe(IDLE_POLL_INTERVAL_MS);
    expect(scheduleRangePollInterval(undefined, NOW)).toBe(IDLE_POLL_INTERVAL_MS);
  });

  it('poll actively while a slot is publishing or a ready slot is due soon or overdue', () => {
    expect(statusWith([{ status: 'publishing', slotAt: iso(3_600_000) }])).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(statusWith([{ status: 'ready', slotAt: iso(DUE_SOON_WINDOW_MS) }])).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(statusWith([{ status: 'ready', slotAt: iso(-1) }])).toBe(ACTIVE_POLL_INTERVAL_MS);
  });

  it('ignore unparseable slot timestamps', () => {
    expect(statusWith([{ status: 'ready', slotAt: 'not-a-date' }])).toBe(IDLE_POLL_INTERVAL_MS);
  });

  it('wakes up when the due-soon window opens instead of sleeping past it', () => {
    expect(statusWith([{ status: 'ready', slotAt: iso(6 * 60_000) }])).toBe(60_000);
    expect(statusWith([{ status: 'ready', slotAt: iso(DUE_SOON_WINDOW_MS + 1) }])).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(statusWith([{ status: 'ready', slotAt: iso(15 * 60_000) }])).toBe(IDLE_POLL_INTERVAL_MS);
    expect(statusWith([{ status: 'ready', slotAt: iso(60 * 60_000) }])).toBe(IDLE_POLL_INTERVAL_MS);
    expect(statusWith([{ status: 'ready', slotAt: iso(30 * 24 * 60 * 60_000) }])).toBe(IDLE_POLL_INTERVAL_MS);
  });

  it('read upcoming slots and range slots respectively', () => {
    const active = [{ status: 'publishing', slotAt: iso(0) }];
    expect(scheduleStatusPollInterval({ upcoming: active }, NOW)).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(scheduleRangePollInterval({ slots: active }, NOW)).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(scheduleRangePollInterval({ slots: [] }, NOW)).toBe(IDLE_POLL_INTERVAL_MS);
  });
});

describe('postDetailPollInterval', () => {
  it('polls quickly while publishing, actively when due soon, and idle otherwise', () => {
    expect(postDetailPollInterval({ slot: { status: 'publishing', slotAt: iso(0) } }, NOW)).toBe(PUBLISHING_POLL_INTERVAL_MS);
    expect(postDetailPollInterval({ slot: { status: 'ready', slotAt: iso(DUE_SOON_WINDOW_MS) } }, NOW)).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(postDetailPollInterval({ slot: { status: 'ready', slotAt: iso(DUE_SOON_WINDOW_MS + 1) } }, NOW)).toBe(ACTIVE_POLL_INTERVAL_MS);
    expect(postDetailPollInterval({ slot: { status: 'ready', slotAt: iso(6 * 60_000) } }, NOW)).toBe(60_000);
    expect(postDetailPollInterval({ slot: { status: 'ready', slotAt: iso(15 * 60_000) } }, NOW)).toBe(IDLE_POLL_INTERVAL_MS);
    expect(postDetailPollInterval({ slot: { status: 'ready', slotAt: iso(60 * 60_000) } }, NOW)).toBe(IDLE_POLL_INTERVAL_MS);
    expect(postDetailPollInterval({ slot: { status: 'ready', slotAt: iso(30 * 24 * 60 * 60_000) } }, NOW)).toBe(IDLE_POLL_INTERVAL_MS);
    expect(postDetailPollInterval({ slot: { status: 'published', slotAt: iso(-60_000) } }, NOW)).toBe(IDLE_POLL_INTERVAL_MS);
    expect(postDetailPollInterval({ slot: { status: 'awaiting_approval', slotAt: iso(0) } }, NOW)).toBe(IDLE_POLL_INTERVAL_MS);
    expect(postDetailPollInterval(null, NOW)).toBe(IDLE_POLL_INTERVAL_MS);
    expect(postDetailPollInterval(undefined, NOW)).toBe(IDLE_POLL_INTERVAL_MS);
  });
});
