import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ATTEMPT_LEASE_SECONDS, MAX_PUBLISH_ATTEMPTS, PUBLISH_IN_PROGRESS_DELAYS_SECONDS, PUBLISH_RETRY_DELAY_SECONDS, WAKEUP_ATTEMPT_LEASE_SECONDS } from '@/lib/publisher/constants';
import { redactKnownUrl } from '@/lib/publisher/discord';
import { imageCleanup } from '@/lib/publisher/existing-media';
import {
  classifyFailure,
  failOutcome,
  isDue,
  inProgressWait,
  isTerminal,
  leaseIso,
  nextDelaySeconds,
  priorAttempts,
  userNotice,
} from '@/lib/publisher/outcomes';
import { scrubErrorText } from '@/lib/publisher/scrub-error';
import { deriveTagsFromTitle, truncateChars } from '@/lib/publisher/text';
import type { AccountOutcome } from '@/lib/publisher/types';

const RUNS = 40;

const secret = fc.stringMatching(/^[A-Za-z0-9]{8,12}$/);
const userId = fc.stringMatching(/^[a-z0-9]{8}$/);
const fileName = fc.stringMatching(/^[a-z0-9]{1,12}$/);

function outcome(overrides: Partial<AccountOutcome> = {}): AccountOutcome {
  return {
    provider: 'youtube',
    accountId: 'acc',
    video: 'vid',
    status: 'retrying',
    attempts: 1,
    code: 'transient',
    requiresUser: false,
    notice: null,
    error: null,
    retryAt: null,
    ...overrides,
  };
}

describe('publish backoff stops after the attempt cap', () => {
  it('grows the delay and then stops retrying', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 6 }), (attempts) => {
        const delay = nextDelaySeconds(attempts);
        if (attempts >= MAX_PUBLISH_ATTEMPTS) {
          expect(delay).toBeNull();
        } else {
          expect(delay).toBe(PUBLISH_RETRY_DELAY_SECONDS[Math.max(attempts - 1, 0)]);
          expect(delay).toBeGreaterThan(0);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('does not wake a published slot, and does wake a retry whose time has passed', () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 3_600_000 }), (skew) => {
        expect(isDue(undefined, now)).toBe(true);
        expect(isDue(outcome({ status: 'published' }), now)).toBe(false);
        expect(isTerminal(outcome({ status: 'published' }))).toBe(true);
        expect(isDue(outcome({ retryAt: new Date(now.getTime() + skew).toISOString() }), now)).toBe(false);
        expect(isDue(outcome({ retryAt: new Date(now.getTime() - skew).toISOString() }), now)).toBe(true);
        expect(isDue(outcome({ retryAt: '' }), now)).toBe(true);
        expect(isDue(outcome({ retryAt: 'not-a-date' }), now)).toBe(true);
        expect(isTerminal(outcome({ status: 'failed', code: 'transient', attempts: 1 }))).toBe(false);
        expect(isTerminal(outcome({ status: 'failed', code: 'transient', attempts: MAX_PUBLISH_ATTEMPTS }))).toBe(true);
        expect(isTerminal(outcome({ status: 'failed', requiresUser: true, attempts: 1 }))).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });

  it('keeps a legacy slot counter and starts a new per-account outcome at zero', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5 }), fc.integer({ min: 0, max: 5 }), (slotAttempts, outcomeAttempts) => {
        expect(priorAttempts(outcome({ attempts: outcomeAttempts }), slotAttempts, true)).toBe(outcomeAttempts);
        expect(priorAttempts(outcome({ attempts: null }), slotAttempts, true)).toBe(slotAttempts);
        expect(priorAttempts(undefined, slotAttempts, true)).toBe(slotAttempts);
        expect(priorAttempts(undefined, slotAttempts, false)).toBe(0);
      }),
      { numRuns: RUNS },
    );
  });

  it('asks the user to reconnect for a user code and not to retry a lost publish', () => {
    for (const code of ['email_not_verified', 'token_expired', 'token_missing', 'disconnected', 'publish_unknown']) {
      expect(classifyFailure(code)).toEqual({ code, requiresUser: true });
      expect(userNotice('youtube', code)).toEqual(expect.any(String));
    }
    expect(userNotice('youtube', 'publish_unknown')).toContain('will not retry');
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z]{3,12}$/).filter((code) => code !== 'transient' && code !== 'disconnected'),
        (code) => {
          expect(classifyFailure(code)).toEqual({ code: 'transient', requiresUser: false });
          expect(userNotice('youtube', code)).toBeNull();
        },
      ),
      { numRuns: RUNS },
    );
    expect(classifyFailure('transient').requiresUser).toBe(false);
    expect(classifyFailure(null)).toEqual({ code: 'transient', requiresUser: false });
  });

  it('backs an in-progress publish off and stops once the backoff ladder is spent', () => {
    const ladderTotal = PUBLISH_IN_PROGRESS_DELAYS_SECONDS.reduce((sum, delay) => sum + delay, 0);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: ladderTotal + ATTEMPT_LEASE_SECONDS }), (waited) => {
        const now = new Date('2026-06-01T12:00:00.000Z');
        const held = outcome({ inProgressWaitSeconds: waited, attempts: 1 });
        failOutcome(held, 'still uploading', 'publish_in_progress', now);
        const spent = waited >= ladderTotal;
        expect(held.status).toBe(spent ? 'failed' : 'retrying');
        expect(held.code).toBe(spent ? 'publish_unknown' : 'publish_in_progress');
        expect(held.requiresUser).toBe(spent);
        expect(held.retryAt === null).toBe(spent);
        if (!spent) {
          const { delaySeconds } = inProgressWait(waited);
          expect(held.inProgressWaitSeconds).toBe(waited + delaySeconds);
          expect(held.retryAt).toBe(new Date(now.getTime() + delaySeconds * 1000).toISOString());
        }
      }),
      { numRuns: RUNS },
    );
  });
});

describe('error text is scrubbed before it is cut', () => {
  it('drops a bearer token from both the head and the tail of a long error', () => {
    fc.assert(
      fc.property(secret, fc.integer({ min: 40, max: 120 }), (value, maxChars) => {
        const tokenText = `Bearer ${value}${'a'.repeat(12)}`;
        const padding = 'x'.repeat(400);
        for (const text of [`${tokenText}\n${padding}`, `${padding}\n${tokenText}`]) {
          const cleaned = scrubErrorText(text, maxChars);
          expect(cleaned).not.toContain(value);
          expect(cleaned.length).toBeLessThanOrEqual(maxChars);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('redacts a known webhook url and its path when the variant is long enough', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z0-9]{8}$/), secret, (hook, value) => {
        const url = `https://discord.example/api/webhooks/${hook}/${value}`;
        const cleaned = redactKnownUrl(`failed ${url} at ${new URL(url).pathname}`, url);
        expect(cleaned).not.toContain(hook);
        expect(cleaned).not.toContain(value);
        expect(cleaned).toContain('[redacted]');
      }),
      { numRuns: RUNS },
    );
  });

  it('truncates on code points', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 0, maxLength: 20, unit: 'binary' }),
        fc.integer({ min: 0, max: 12 }),
        (text, max) => {
          const withEmoji = `${text}😀`;
          expect(truncateChars(withEmoji, max)).toBe(Array.from(withEmoji).slice(0, max).join(''));
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('derives unique lowercase tags and falls back when every word was dropped', () => {
    fc.assert(
      fc.property(fc.array(fc.stringMatching(/^[a-z]{3,8}$/), { minLength: 1, maxLength: 6 }), (words) => {
        const tags = deriveTagsFromTitle(words.join(' '));
        expect(new Set(tags).size).toBe(tags.length);
        expect(tags.length).toBeLessThanOrEqual(8);
        expect(tags.every((tag) => tag === tag.toLowerCase())).toBe(true);
        expect(tags).toEqual(deriveTagsFromTitle(words.join(' ')));
      }),
      { numRuns: RUNS },
    );
    expect(deriveTagsFromTitle('12 34')).toEqual(['12', '34']);
    expect(deriveTagsFromTitle('')).toEqual([]);
  });
});

describe('image cleanup stays inside the slot owner prefix', () => {
  it('returns the upload only for an image path under that user, with no empty or parent segment', () => {
    fc.assert(
      fc.property(userId, fileName, userId, (owner, name, other) => {
        const ref = `scheduled-media/${owner}/${name}.png`;
        expect(imageCleanup({ mediaKind: 'image', mediaRef: ref, userId: owner })).toEqual({ bucket: 'uploads', path: ref });
        expect(imageCleanup({ mediaKind: 'image', mediaRef: `scheduled-media/${owner}/../${name}.png`, userId: owner })).toBeNull();
        expect(imageCleanup({ mediaKind: 'image', mediaRef: `scheduled-media/${owner}//${name}.png`, userId: owner })).toBeNull();
        expect(imageCleanup({ mediaKind: 'upload', mediaRef: ref, userId: owner })).toBeNull();
        expect(imageCleanup({ mediaKind: 'image', mediaRef: ref, userId: null })).toBeNull();
        if (other !== owner) {
          expect(imageCleanup({ mediaKind: 'image', mediaRef: ref, userId: other })).toBeNull();
        }
      }),
      { numRuns: RUNS },
    );
  });
});

describe('a publish lease follows the lease the run was claimed with', () => {
  it('adds the lease to the clock that was passed in', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2024, 0, 1), max: Date.UTC(2030, 0, 1) }),
        fc.constantFrom(ATTEMPT_LEASE_SECONDS, WAKEUP_ATTEMPT_LEASE_SECONDS),
        (ms, leaseSeconds) => {
          const now = new Date(ms);
          expect(Date.parse(leaseIso(now, leaseSeconds)) - now.getTime()).toBe(leaseSeconds * 1000);
        },
      ),
      { numRuns: RUNS },
    );
  });
});
