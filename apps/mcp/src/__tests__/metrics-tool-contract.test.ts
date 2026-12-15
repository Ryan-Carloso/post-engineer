import { describe, expect, it } from 'vitest';
import {
  metricsSearchParams,
  parseMetricsQuery,
  parseRetentionCurveQuery,
} from '../contracts/metrics.js';
import type { MetricsWindow } from '../contracts/metrics.js';
import type { SocialProvider } from '../contracts/providers.js';
import { METRICS_NONE } from '../limits.js';
import { GetPostMetricsSchema, GetYouTubeRetentionCurveSchema } from '../tools-posts.js';

const PERSONA = '0b7c2c55-4a3e-4c55-9d7e-1f2a3b4c5d6e';

type MetricsCase = { args: Record<string, string>; accept: boolean };

const METRICS_CASES: MetricsCase[] = [
  { args: { window: '7d' }, accept: true },
  {
    args: { window: '3d', persona: PERSONA, account: 'UC-1', provider: 'youtube' },
    accept: true,
  },
  { args: { window: '28d', persona: METRICS_NONE }, accept: true },
  { args: { window: '30d' }, accept: false },
  { args: { window: '7d', persona: 'not-a-uuid' }, accept: false },
  { args: { window: '7d', provider: 'tiktok' }, accept: false },
  { args: { window: '7d', account: '' }, accept: false },
  { args: { window: '7d', postId: '22222222-3333-4444-8555-666666666666' }, accept: true },
  { args: { window: '7d', postId: 'post-1' }, accept: false },
];

function metricsParams(args: Record<string, string>): URLSearchParams {
  return metricsSearchParams({
    window: args.window as MetricsWindow,
    personaId: args.persona ?? null,
    accountId: args.account ?? null,
    provider: (args.provider ?? null) as SocialProvider | null,
    postId: args.postId ?? null,
  });
}

describe('get_post_metrics tool schema agrees with the shared contract', () => {
  it.each(METRICS_CASES)('tool and contract agree on $args', ({ args, accept }) => {
    expect(GetPostMetricsSchema.safeParse(args).success).toBe(accept);
    expect(parseMetricsQuery(metricsParams(args)).ok).toBe(accept);
  });

  it('the tool rejects the retired 24h window that the route still reads as history', () => {
    expect(GetPostMetricsSchema.safeParse({ window: '24h' }).success).toBe(false);
    expect(parseMetricsQuery(new URLSearchParams({ window: '24h' })).ok).toBe(true);
  });

  it('a missing window is rejected by both', () => {
    expect(GetPostMetricsSchema.safeParse({}).success).toBe(false);
    expect(parseMetricsQuery(new URLSearchParams()).ok).toBe(false);
  });
});

type RetentionCase = { args: Record<string, string>; accept: boolean };

const RETENTION_CASES: RetentionCase[] = [
  { args: { account: 'UC1', video: 'abc-_9' }, accept: true },
  { args: { account: 'UC1', video: 'a'.repeat(64) }, accept: true },
  { args: { account: 'UC1', video: 'a'.repeat(65) }, accept: false },
  { args: { account: '', video: 'abc' }, accept: false },
  { args: { account: 'a'.repeat(201), video: 'abc' }, accept: false },
  { args: { account: 'UC1', video: 'a;b' }, accept: false },
];

describe('retention_curve tool schema agrees with the shared contract', () => {
  it.each(RETENTION_CASES)('tool and contract agree on $args', ({ args, accept }) => {
    expect(GetYouTubeRetentionCurveSchema.safeParse(args).success).toBe(accept);
    const parsed = parseRetentionCurveQuery(new URLSearchParams(args));
    expect('error' in parsed).toBe(!accept);
  });

  it('a missing video is rejected by both', () => {
    expect(GetYouTubeRetentionCurveSchema.safeParse({ account: 'UC1' }).success).toBe(false);
    const parsed = parseRetentionCurveQuery(new URLSearchParams({ account: 'UC1' }));
    expect('error' in parsed).toBe(true);
  });
});
