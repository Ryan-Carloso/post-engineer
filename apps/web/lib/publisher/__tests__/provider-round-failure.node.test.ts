import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { blankOutcome } from '@/lib/publisher/outcomes';
import { notePublishRejection } from '@/lib/publisher/provider-round-failure';
import type { ProviderRound } from '@/lib/publisher/provider-round';
import type { AccountPublishResult } from '@/lib/publisher/publish-accounts';
import { scrubErrorText } from '@/lib/publisher/scrub-error';
import type { PublishContentRejected } from '@/lib/upload/publish-content';

const NOW = new Date('2026-12-27T12:00:00.000Z');
const RAW_DETAIL = 'Mastodon 422 from https://user:pw@api.example.com/v1/statuses token=SECRET123 in /srv/data/cache/clip.mp4';

function makeRound(): { round: ProviderRound; result: AccountPublishResult } {
  const result = { providerFailures: [] } as unknown as AccountPublishResult;
  const round = {
    slot: { id: 'slot-1' },
    result,
    noteError: vi.fn(),
  } as unknown as ProviderRound;
  return { round, result };
}

function rejectedWith(detail: unknown): PublishContentRejected {
  return {
    ok: false,
    status: 422,
    errorCode: 'content_rejected',
    error: 'HTTP 422 validation failed',
    cause: { detail },
  };
}

describe('notePublishRejection', () => {
  it('scrubs the remote detail before it reaches the outcome and the stored provider failure', () => {
    const { round, result } = makeRound();
    const outcome = blankOutcome('mastodon', 'mastodon.social:1', 'clip.mp4', 1);
    notePublishRejection(round, 'mastodon', [outcome], rejectedWith(RAW_DETAIL), NOW);
    expect(result.providerFailures).toHaveLength(1);
    expect(result.providerFailures[0]?.detail).toBe(scrubErrorText(RAW_DETAIL, 500));
    expect(result.providerFailures[0]?.detail).not.toContain('SECRET123');
    expect(result.providerFailures[0]?.detail).not.toContain('user:pw');
    expect(outcome.detail).not.toContain('SECRET123');
  });

  it('omits the detail from the provider failure when the cause carries none', () => {
    const { round, result } = makeRound();
    const outcome = blankOutcome('mastodon', 'mastodon.social:1', 'clip.mp4', 1);
    notePublishRejection(round, 'mastodon', [outcome], rejectedWith(undefined), NOW);
    expect(result.providerFailures).toHaveLength(1);
    expect(result.providerFailures[0]).not.toHaveProperty('detail');
  });
});
