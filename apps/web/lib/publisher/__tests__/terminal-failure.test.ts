import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { logger } from '@/lib/logger';
import {
  newlyFailedOutcomes,
  reportTerminalProviderFailures,
  reportTerminalSlotFailure,
  snapshotFailedOutcomes,
} from '@/lib/publisher/terminal-failure';
import type { AccountOutcome } from '@/lib/publisher/types';

function outcome(overrides: Partial<AccountOutcome> = {}): AccountOutcome {
  return {
    provider: 'youtube',
    accountId: 'yt-1',
    video: 'clip.mp4',
    status: 'failed',
    attempts: 3,
    code: 'upload_limit',
    requiresUser: false,
    notice: null,
    error: 'upstream body with Bearer secret-token-value',
    detail: 'detail with Bearer secret-token-value',
    retryAt: null,
    ...overrides,
  };
}

describe('terminal publish failure reporting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reports one exception per provider and code with the scrubbed detail, never the raw upstream text', () => {
    reportTerminalProviderFailures('slot-1', [
      outcome(),
      outcome({ accountId: 'yt-2' }),
      outcome({ provider: 'bluesky', accountId: 'bs-1', code: 'retries_exhausted' }),
    ]);

    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(
      '[publisher] terminal publish failure',
      expect.objectContaining({ name: 'TerminalPublishFailure', message: 'terminal publish failure: youtube+upload_limit' }),
      {
        slotId: 'slot-1',
        provider: 'youtube',
        error_code: 'upload_limit',
        fingerprint: 'publish:youtube:upload_limit',
        $exception_fingerprint: 'publish:youtube:upload_limit',
        requiresUser: false,
        attempts: 3,
        detail: 'detail with Bearer [redacted]',
      },
    );
    expect(logger.error).toHaveBeenCalledWith(
      '[publisher] terminal publish failure',
      expect.objectContaining({ name: 'TerminalPublishFailure', message: 'terminal publish failure: bluesky+retries_exhausted' }),
      expect.objectContaining({ provider: 'bluesky', error_code: 'retries_exhausted' }),
    );
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain('secret-token-value');
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('never reports a retrying or published outcome', () => {
    reportTerminalProviderFailures('slot-1', [
      outcome({ status: 'retrying', code: 'transient' }),
      outcome({ status: 'retrying', code: 'upload_limit' }),
      outcome({ status: 'published', code: null }),
    ]);

    expect(logger.error).not.toHaveBeenCalled();
  });

  it('only newly failed outcomes are reported, a carried terminal failure is not repeated', () => {
    const carried = outcome();
    const before = snapshotFailedOutcomes([carried, outcome({ provider: 'bluesky', status: 'retrying', code: 'transient' })]);
    const fresh = outcome({ provider: 'bluesky', accountId: 'bs-1', code: 'retries_exhausted' });

    expect(newlyFailedOutcomes(before, [carried, fresh])).toEqual([fresh]);
    expect(newlyFailedOutcomes(before, [carried])).toEqual([]);
  });

  it('a terminal slot failure without provider outcomes reports one scrubbed exception', () => {
    reportTerminalSlotFailure('slot-1', 'slot has no uploaded media Bearer secret-token-value');

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      '[publisher] terminal publish failure',
      expect.objectContaining({ name: 'TerminalPublishFailure', message: 'terminal publish failure: slot' }),
      expect.objectContaining({
        slotId: 'slot-1',
        fingerprint: 'publish:slot:terminal',
        $exception_fingerprint: 'publish:slot:terminal',
      }),
    );
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain('secret-token-value');
  });
});
