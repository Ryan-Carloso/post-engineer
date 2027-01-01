import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signWakeupBody } from '@/lib/dispatch/signature';

const capture = vi.fn();
const captureException = vi.fn();
const answerFiredSlot = vi.fn();
const answerMetricsFire = vi.fn();
const answerMediaFire = vi.fn();
const answerTokenFire = vi.fn();

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, after: vi.fn() };
});
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/posthog-server', () => ({ getPostHogServer: () => ({ capture, captureException }) }));
vi.mock('@/lib/publisher/fired-slot', () => ({ createRunOneDeps: () => ({}) }));
vi.mock('@/lib/publisher/run-one', () => ({ answerFiredSlot: (...args: unknown[]) => answerFiredSlot(...args) }));
vi.mock('@/lib/metrics/metrics-fire-deps', () => ({ createMetricsFireDeps: () => ({}) }));
vi.mock('@/lib/metrics/metrics-fire', () => ({ answerMetricsFire: (...args: unknown[]) => answerMetricsFire(...args) }));
vi.mock('@/lib/dispatch/media-fire', () => ({ answerMediaFire: (...args: unknown[]) => answerMediaFire(...args) }));
vi.mock('@/lib/dispatch/token-fire', () => ({ answerTokenFire: (...args: unknown[]) => answerTokenFire(...args) }));

import { POST as expireMedia } from '@/app/api/internal/expire-media/route';
import { POST as collectMetrics } from '@/app/api/internal/collect-metrics/route';
import { POST as publishSlot } from '@/app/api/internal/publish-slot/route';
import { POST as refreshToken } from '@/app/api/internal/refresh-token/route';

const ID = '00000000-0000-4000-8000-0000000000a1';
const SECRET = 'route-secret';

function fire(key: string): Request {
  const body = JSON.stringify({ key, at: 1_000, version: 1_000 });
  const timestamp = String(Math.floor(Date.now() / 1000));
  return new Request('https://app.example/api/internal/fire', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-wakeup-timestamp': timestamp,
      'x-wakeup-signature': signWakeupBody(SECRET, timestamp, body),
    },
    body,
  });
}

const work = async () => undefined;

const ANSWERED = [
  { event: 'wakeup_slot_fired', key: `slot:${ID}`, post: publishSlot, outcome: 'claimed', arrange: () => answerFiredSlot.mockResolvedValue({ status: 202, outcome: 'claimed', work }) },
  { event: 'wakeup_slot_fired', key: `slot:${ID}`, post: publishSlot, outcome: 'not_due', arrange: () => answerFiredSlot.mockResolvedValue({ status: 200, outcome: 'not_due' }) },
  { event: 'wakeup_metrics_fired', key: `metrics:${ID}`, post: collectMetrics, outcome: 'claimed', arrange: () => answerMetricsFire.mockResolvedValue({ status: 202, outcome: 'claimed', work }) },
  { event: 'wakeup_metrics_fired', key: `metrics:${ID}`, post: collectMetrics, outcome: 'stale', arrange: () => answerMetricsFire.mockResolvedValue({ status: 200, outcome: 'stale' }) },
  { event: 'wakeup_media_expiry_fired', key: `media:video_upload:${ID}`, post: expireMedia, outcome: 'removed', arrange: () => answerMediaFire.mockResolvedValue('removed') },
  { event: 'wakeup_media_expiry_fired', key: `media:video_upload:${ID}`, post: expireMedia, outcome: 'not_expired', arrange: () => answerMediaFire.mockResolvedValue('not_expired') },
  { event: 'wakeup_token_refresh_fired', key: `token:${ID}`, post: refreshToken, outcome: 'refreshed', arrange: () => answerTokenFire.mockResolvedValue('refreshed') },
  { event: 'wakeup_token_refresh_fired', key: `token:${ID}`, post: refreshToken, outcome: 'not_due', arrange: () => answerTokenFire.mockResolvedValue('not_due') },
];

const RETRIED = [
  { name: 'publish-slot', key: `slot:${ID}`, post: publishSlot, outcome: 'locked', arrange: () => answerFiredSlot.mockResolvedValue({ status: 503, outcome: 'locked' }) },
  { name: 'collect-metrics', key: `metrics:${ID}`, post: collectMetrics, outcome: 'rearm_failed', arrange: () => answerMetricsFire.mockResolvedValue({ status: 500, outcome: 'rearm_failed' }) },
  { name: 'expire-media', key: `media:video_upload:${ID}`, post: expireMedia, outcome: 'failed', arrange: () => answerMediaFire.mockResolvedValue('failed') },
  { name: 'refresh-token', key: `token:${ID}`, post: refreshToken, outcome: 'failed', arrange: () => answerTokenFire.mockResolvedValue('failed') },
];

describe('the telemetry of a wake-up', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('WAKEUP_URL', 'https://wakeup.example');
    vi.stubEnv('WAKEUP_API_TOKEN', 'token');
    vi.stubEnv('WAKEUP_SIGNING_SECRET', SECRET);
  });

  it.each(ANSWERED)('$event says that the outcome was $outcome', async ({ event, key, post, outcome, arrange }) => {
    arrange();
    const response = await post(fire(key));
    expect(await response.json()).toEqual({ outcome });
    await vi.waitFor(() => expect(capture).toHaveBeenCalledWith(event, expect.objectContaining({ outcome })));
  });

  it.each(RETRIED)('the error report of $name says that the outcome was $outcome', async ({ key, post, outcome, arrange }) => {
    arrange();
    await post(fire(key));
    await vi.waitFor(() => expect(captureException).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ outcome })));
  });
});
