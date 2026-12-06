import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

import { APPROVAL_SLOT_GRACE_MS, awaitingSlots, isSlotExpired } from '@/lib/approval-queue';
import { orderReviewSlots, reviewSecondsLeft } from '@/lib/approval-review';
import { nextUtcMonthStart } from '@/lib/beta-limits';
import { createMcpVersionGate } from '@/lib/mcp-version-gate';
import { previewOf } from '@/lib/prompt-version-history';
import { PROMPT_VERSION_PREVIEW_LENGTH } from '@/lib/contracts/prompts';
import {
  comparisonLabel,
  comparePrompts,
  median,
  signTestPValue,
  type ComparedVideo,
  type ComparisonLabel,
  type PromptVersionFacts,
} from '@/lib/experiments/prompt-comparison';
import { SCHEDULED_POST_STATUSES, mapSlot, type ScheduledSlot, type SlotRow } from '@/lib/schedule-status';
import { distributeSlots } from '@/lib/schedule/slot-distribution';
import { SCHEDULE_MAX_AHEAD_DAYS, SCHEDULE_MIN_ADVANCE_HOURS, validateScheduleWindow } from '@/lib/schedule-window';
import { isUuid, resolveSlotUuid } from '@/lib/schedule-slot-id';
import { hasExplicitOffset, parseZonedDateTime } from '@/lib/timezone';
import { createWarnOnce } from '@/lib/warn-once';
import { diffText } from '@/lib/text-diff';

const RUNS = 40;

const instant = fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2034, 11, 31) }).map((ms) => new Date(ms));

const uuidText = fc.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

function slot(id: string, slotAt: string, status: ScheduledSlot['status'] = 'awaiting_approval'): ScheduledSlot {
  return { id, scheduleId: 'schedule', slotAt, status, title: null };
}

function encodeHyphens(value: string, rounds: number): string {
  let current = value;
  for (let round = 0; round < rounds; round += 1) {
    current = current.replace(/%/g, '%25').replace(/-/g, '%2D');
  }
  return current;
}

const LABEL_RANK: Record<ComparisonLabel, number> = {
  insufficient: 0,
  no_signal: 1,
  indicative: 2,
  clear: 3,
};

describe('a publish time is inside the 3 hour to 30 day window', () => {
  it('accepts the closed window and rejects an instant outside it', () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const minMs = SCHEDULE_MIN_ADVANCE_HOURS * 60 * 60 * 1000;
    const maxMs = SCHEDULE_MAX_AHEAD_DAYS * 24 * 60 * 60 * 1000;
    fc.assert(
      fc.property(fc.integer({ min: minMs, max: maxMs }), (delta) => {
        expect(validateScheduleWindow(new Date(now.getTime() + delta), now)).toEqual({ ok: true });
      }),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(fc.integer({ min: 1, max: minMs }), (early) => {
        expect(validateScheduleWindow(new Date(now.getTime() + minMs - early), now).ok).toBe(false);
        expect(validateScheduleWindow(new Date(now.getTime() + maxMs + early), now).ok).toBe(false);
      }),
      { numRuns: RUNS },
    );
    expect(validateScheduleWindow('not-a-date', now).ok).toBe(false);
  });
});

describe('a naive publish time is wall-clock time in the request timezone', () => {
  it('keeps an explicit offset and shifts a naive clock by the zone', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2021, max: 2030 }),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 1, max: 28 }),
        fc.integer({ min: 0, max: 23 }),
        fc.integer({ min: 0, max: 59 }),
        (year, month, day, hour, minute) => {
          const monthText = String(month).padStart(2, '0');
          const dayText = String(day).padStart(2, '0');
          const hourText = String(hour).padStart(2, '0');
          const minuteText = String(minute).padStart(2, '0');
          const naive = `${year}-${monthText}-${dayText}T${hourText}:${minuteText}:00`;
          const zoned = `${naive}Z`;
          expect(hasExplicitOffset(zoned)).toBe(true);
          expect(hasExplicitOffset(naive)).toBe(false);
          const inUtc = parseZonedDateTime(zoned, 'America/Sao_Paulo');
          const inZone = parseZonedDateTime(zoned, 'UTC');
          expect(inUtc?.toISOString()).toBe(inZone?.toISOString());
          const naiveUtc = parseZonedDateTime(naive, 'UTC');
          const naiveSaoPaulo = parseZonedDateTime(naive, 'America/Sao_Paulo');
          expect(naiveUtc?.toISOString()).toBe(new Date(Date.UTC(year, month - 1, day, hour, minute, 0)).toISOString());
          expect(naiveSaoPaulo && naiveUtc ? naiveSaoPaulo.getTime() - naiveUtc.getTime() : 0).toBe(3 * 60 * 60 * 1000);
        },
      ),
      { numRuns: RUNS },
    );
    expect(parseZonedDateTime('   ', 'UTC')).toBeNull();
  });

  it('rejects non-string input', () => {
    expect(parseZonedDateTime(41, 'UTC')).toBeNull();
  });
});

describe('beta usage resets at the next UTC month', () => {
  it('returns midnight UTC on the first of the following month', () => {
    fc.assert(
      fc.property(instant, (now) => {
        const next = nextUtcMonthStart(now);
        expect(next.toISOString()).toBe(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString());
        expect(next.getTime()).toBeGreaterThan(now.getTime());
      }),
      { numRuns: RUNS },
    );
  });
});

describe('slot ids resolve after percent-decoding', () => {
  it('returns a bare uuid, the slot half of a batch key, and up to three encodings', () => {
    fc.assert(
      fc.property(uuidText, uuidText, fc.integer({ min: 0, max: 3 }), (scheduleId, slotId, rounds) => {
        expect(isUuid(slotId)).toBe(true);
        expect(resolveSlotUuid(encodeHyphens(slotId, rounds))).toBe(slotId);
        expect(resolveSlotUuid(encodeHyphens(`batch:${scheduleId}:slot:${slotId}`, rounds))).toBe(slotId);
        expect(resolveSlotUuid(encodeHyphens(slotId, 4))).toBeNull();
        expect(resolveSlotUuid(`slot-${slotId}`)).toBeNull();
      }),
      { numRuns: RUNS },
    );
  });
});

describe('expired remains a stored post status', () => {
  it('lists expired among the stored statuses', () => {
    expect(SCHEDULED_POST_STATUSES).toContain('expired');
  });

  it('maps every status through, and fills a missing description with null', () => {
    fc.assert(
      fc.property(fc.constantFrom(...SCHEDULED_POST_STATUSES), uuidText, fc.option(fc.string(), { nil: undefined }), (status, id, description) => {
        const row: SlotRow = { id, schedule_id: 's', slot_at: '2026-06-01T00:00:00.000Z', status, title: null, description };
        const mapped = mapSlot(row);
        expect(mapped.status).toBe(status);
        expect(mapped.description).toBe(description ?? null);
      }),
      { numRuns: RUNS },
    );
  });
});

describe('the approval queue', () => {
  it('keeps a slot through the grace window and sorts awaiting slots by time', () => {
    fc.assert(
      fc.property(instant, fc.array(instant, { minLength: 1, maxLength: 8 }), (now, times) => {
        const atGrace = new Date(now.getTime() - APPROVAL_SLOT_GRACE_MS).toISOString();
        const pastGrace = new Date(now.getTime() - APPROVAL_SLOT_GRACE_MS - 1).toISOString();
        expect(isSlotExpired({ slotAt: atGrace }, now.getTime())).toBe(false);
        expect(isSlotExpired({ slotAt: pastGrace }, now.getTime())).toBe(true);
        const mixed = times.flatMap((time, index) => [
          slot(`a-${index}`, time.toISOString(), 'awaiting_approval'),
          slot(`p-${index}`, time.toISOString(), 'published'),
        ]);
        const awaiting = awaitingSlots(mixed);
        expect(awaiting.every((entry) => entry.status === 'awaiting_approval')).toBe(true);
        const ordered = [...awaiting].sort((left, right) => left.slotAt.localeCompare(right.slotAt));
        expect(awaiting.map((entry) => entry.id)).toEqual(ordered.map((entry) => entry.id));
      }),
      { numRuns: RUNS },
    );
  });

  it('moves skipped cards to the end and leaves the rest in place', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.stringMatching(/^[a-z]{1,6}$/), { minLength: 1, maxLength: 6 }),
        fc.integer({ min: 0, max: 5 }),
        (ids, skipCount) => {
          const slots = ids.map((id, index) => slot(id, new Date(Date.UTC(2026, 0, index + 1)).toISOString()));
          const skippedIds = ids.slice(0, Math.min(skipCount, ids.length));
          const ordered = orderReviewSlots(slots, skippedIds);
          const skipped = new Set(skippedIds);
          expect(ordered.map((entry) => entry.id)).toEqual([
            ...ids.filter((id) => !skipped.has(id)),
            ...skippedIds,
          ]);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('never shows a negative undo countdown', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 20_000 }), fc.integer({ min: -5_000, max: 5_000 }), (deadline, skew) => {
        expect(reviewSecondsLeft(deadline, deadline + skew)).toBeGreaterThanOrEqual(0);
        if (skew <= 0) expect(reviewSecondsLeft(deadline, deadline + skew)).toBe(Math.max(0, Math.ceil(-skew / 1000)));
      }),
      { numRuns: RUNS },
    );
  });
});

describe('prompt versions and comparisons stay ordered', () => {
  it('cuts a preview on a code point and marks only the overflow as truncated', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 400, unit: 'binary' }), (body) => {
        const points = Array.from(body);
        const preview = previewOf(body);
        expect(Array.from(preview.preview)).toEqual(points.slice(0, PROMPT_VERSION_PREVIEW_LENGTH));
        expect(preview.previewTruncated).toBe(points.length > PROMPT_VERSION_PREVIEW_LENGTH);
      }),
      { numRuns: RUNS },
    );
  });

  it('does not strengthen a label when more prompts are compared', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 12 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 0, max: 4 }),
        (compared, pValue, groups, extra) => {
          const weaker = comparisonLabel(compared, pValue, groups + extra);
          const stronger = comparisonLabel(compared, pValue, groups);
          expect(LABEL_RANK[weaker]).toBeLessThanOrEqual(LABEL_RANK[stronger]);
          if (compared < 5) expect(weaker).toBe('insufficient');
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('sorts accounts by sample size and keeps an unversioned group last', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            provider: fc.constantFrom('youtube', 'instagram', 'tiktok'),
            accountId: fc.stringMatching(/^[a-z]{1,4}$/),
            views: fc.integer({ min: 0, max: 1000 }),
            prompted: fc.boolean(),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        (rows) => {
          const videos: ComparedVideo[] = rows.map((row) => ({
            provider: row.provider,
            accountId: row.accountId,
            views: row.views,
            promptVersionId: row.prompted ? '11111111-1111-4111-8111-111111111111' : null,
          }));
          const facts: PromptVersionFacts[] = [
            { versionId: '11111111-1111-4111-8111-111111111111', slug: 'hook', title: 'Hook', version: 1, source: 'user' },
          ];
          const accounts = comparePrompts(videos, facts);
          const keys = accounts.map((account) => `${account.videos}:${account.provider}:${account.accountId}`);
          const sorted = [...accounts].sort(
            (left, right) => right.videos - left.videos || left.provider.localeCompare(right.provider) || left.accountId.localeCompare(right.accountId),
          );
          expect(keys).toEqual(sorted.map((account) => `${account.videos}:${account.provider}:${account.accountId}`));
          for (const account of accounts) {
            const nulls = account.prompts.filter((prompt) => prompt.versionId === null);
            if (nulls.length > 0) expect(account.prompts.at(-1)?.versionId).toBeNull();
          }
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('keeps a median inside the sample and a sign-test p-value inside 0 to 1', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -50, max: 50 }), { maxLength: 12 }), (values) => {
        const middle = median(values);
        const shuffled = median([...values].reverse());
        expect(middle).toBe(shuffled);
        if (values.length === 0) expect(middle).toBeNull();
        if (middle !== null) {
          expect(middle).toBeGreaterThanOrEqual(Math.min(...values));
          expect(middle).toBeLessThanOrEqual(Math.max(...values));
        }
      }),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 8 }), fc.integer({ min: 0, max: 8 }), (above, below) => {
        const pValue = signTestPValue(above, below);
        expect(pValue).toBe(signTestPValue(below, above));
        expect(pValue).toBeGreaterThanOrEqual(0);
        expect(pValue).toBeLessThanOrEqual(1);
      }),
      { numRuns: RUNS },
    );
  });
});

describe('daily slots stay on or after the start', () => {
  it('returns the requested count in chronological order', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 8 }), fc.integer({ min: 0, max: 20 }), (count, startHour) => {
        const start = `2026-06-01T${String(startHour).padStart(2, '0')}:00:00`;
        const slots = distributeSlots({ startAtISO: start, times: ['09:15', '15:45', '09:15'], timezone: 'UTC', count });
        expect(slots).toHaveLength(count);
        const times = slots.map((entry) => Date.parse(entry.slotAtISO));
        expect(times.every((time) => time >= Date.parse(`${start}Z`))).toBe(true);
        expect(times).toEqual([...times].sort((left, right) => left - right));
        for (let index = 1; index < times.length; index += 1) expect(times[index]).toBeGreaterThan(times[index - 1]);
      }),
      { numRuns: RUNS },
    );
  });
});

describe('a word diff rebuilds both sides', () => {
  it('joins kept and added text back to the after string, and kept and removed text back to the before string', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40, unit: 'binary' }), fc.string({ maxLength: 40, unit: 'binary' }), fc.integer({ min: 1, max: 80 }), (before, after, maxCells) => {
        const diff = diffText(before, after, maxCells);
        const rebuiltAfter = diff.segments.filter((segment) => segment.kind !== 'removed').map((segment) => segment.text).join('');
        const rebuiltBefore = diff.segments.filter((segment) => segment.kind !== 'added').map((segment) => segment.text).join('');
        expect(rebuiltAfter).toBe(after);
        expect(rebuiltBefore).toBe(before);
        if (before === after) {
          expect(diff.addedWords).toBe(0);
          expect(diff.removedWords).toBe(0);
        }
      }),
      { numRuns: RUNS },
    );
  });
});

describe('a version mismatch warns once per pair per window', () => {
  it('answers 426 for every other version and stays quiet for the required one', () => {
    vi.stubEnv('REQUIRED_MCP_VERSION', '2.3.4');
    try {
      let now = 1_000;
      const gate = createMcpVersionGate({ now: () => now });
      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 9 }),
          fc.integer({ min: 0, max: 9 }),
          fc.integer({ min: 0, max: 9 }),
          (major, minor, patch) => {
            const version = `${major}.${minor}.${patch}`;
            const response = gate(new Request('https://example.com/api/mcp', { headers: { 'x-mcp-version': version } }));
            if (version === '2.3.4') expect(response).toBeNull();
            else expect(response?.status).toBe(426);
          },
        ),
        { numRuns: RUNS },
      );
      expect(gate(new Request('https://example.com/api/mcp'))).toBeNull();
      expect(gate(new Request('https://example.com/api/mcp', { headers: { 'x-mcp-version': 'nope' } }))?.status).toBe(426);
      const warn = createWarnOnce({ windowMs: 1_000, maxKeys: 2, now: () => now });
      expect(warn('old 2.3.4')).toBe(true);
      expect(warn('old 2.3.4')).toBe(false);
      now += 1_000;
      expect(warn('old 2.3.4')).toBe(true);
      expect(warn('other 2.3.4')).toBe(true);
      expect(warn('third 2.3.4')).toBe(true);
      expect(warn('old 2.3.4')).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
