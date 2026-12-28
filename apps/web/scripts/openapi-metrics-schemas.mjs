import { RETENTION_DROP_PHASES } from '../../../shared/contracts/retention-drop.ts';

export function metricsOperationSchemas({ success, object, anyObject, str }) {
  return {
    'GET /api/metrics': {
      query: [
        { name: 'window', required: true, enum: ['3d', '7d', '28d'] },
        ...['persona', 'account', 'provider', 'post'].map((name) => ({ name, required: false })),
      ],
      response: success({
        rows: { type: 'array', items: anyObject },
        live: { type: 'array', items: anyObject },
        truncated: { type: 'boolean' },
      }),
    },
    'GET /api/metrics/last-24h': {
      query: ['persona', 'account', 'provider'].map((name) => ({ name, required: false })),
      response: success({
        rows: { type: 'array', items: anyObject },
        totals: object({
          views: { type: 'number' },
          engagement: { type: 'number' },
          videos: { type: 'number' },
          measurements: { type: 'number' },
        }),
        skipped: object({ noBaseline: { type: 'number' }, stale: { type: 'number' } }),
        counterResets: { type: 'number' },
        truncated: { type: 'boolean' },
        asOf: { type: 'string', nullable: true },
      }),
    },
    'GET /api/metrics/publish-failures': {
      query: [
        { name: 'period', required: false, enum: ['7d', '28d'] },
        ...['persona', 'account', 'provider'].map((name) => ({ name, required: false })),
      ],
      response: success({
        period: { type: 'string', enum: ['7d', '28d'] },
        bars: {
          type: 'array',
          items: object({
            provider: { type: 'string', nullable: true },
            category: { type: 'string', enum: ['auth', 'rate_limit', 'provider', 'validation', 'other'] },
            count: { type: 'number' },
            cumulativePct: { type: 'number' },
          }),
        },
        total: { type: 'number' },
        truncated: { type: 'boolean' },
      }),
    },
    'GET /api/metrics/persona-series': {
      query: [
        { name: 'persona', required: true },
        { name: 'period', required: true, enum: ['7d', '30d', 'custom'] },
        { name: 'from', required: false },
        { name: 'to', required: false },
      ],
      response: success({
        period: { type: 'string', enum: ['7d', '30d', 'custom'] },
        days: { type: 'array', items: str },
        networks: { type: 'array', items: anyObject },
        posts: { type: 'array', items: anyObject },
        whop: anyObject,
      }),
    },
    'GET /api/metrics/retention-curve': {
      extraResponses: {
        403: 'YOUTUBE_ANALYTICS_SCOPE_MISSING or YOUTUBE_RECONNECT_REQUIRED: reconnect YouTube.',
        502: 'YOUTUBE_ANALYTICS_REJECTED or YOUTUBE_ANALYTICS_UNAVAILABLE: retry later.',
      },
      query: [
        { name: 'account', required: true },
        { name: 'video', required: true },
      ],
      response: success({
        points: {
          type: 'array',
          items: object({
            ratio: { type: 'number' },
            audienceWatchRatio: { type: 'number' },
            relativeRetentionPerformance: { type: 'number', nullable: true },
          }),
        },
        drop: {
          ...object({
            atRatio: { type: 'number', description: 'Elapsed share of the video (0..1) where the steepest step starts.' },
            atSeconds: { type: 'number', nullable: true, description: 'atRatio in seconds; null when YouTube reports no usable duration.' },
            fromWatch: { type: 'number' },
            toWatch: { type: 'number' },
            phase: { type: 'string', enum: [...RETENTION_DROP_PHASES] },
          }),
          nullable: true,
          description: 'The steepest drop in the curve, or null when no step loses enough of the starting audience.',
        },
        startDate: str,
        endDate: str,
        provisional: { type: 'boolean' },
      }),
    },
  };
}
