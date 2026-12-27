import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';
import { SOCIAL_PROVIDERS, isSocialProvider, type SocialProvider } from './providers.js';
import { RETENTION_DROP_PHASES } from './retention-drop.js';

export const METRICS_WINDOWS = ['3d', '7d', '28d'] as const;
export type MetricsWindow = (typeof METRICS_WINDOWS)[number];

export const HISTORY_METRICS_WINDOWS = ['24h'] as const;
type HistoryMetricsWindow = (typeof HISTORY_METRICS_WINDOWS)[number];
export type ReadableMetricsWindow = MetricsWindow | HistoryMetricsWindow;

export const METRICS_NONE = '^@none';

export const METRICS_FILTER_MAX_LENGTH = 200;

export const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const ANALYTICS_STATUSES = ['ok', 'scope_missing', 'not_owned', 'no_data'] as const;
export type AnalyticsStatus = (typeof ANALYTICS_STATUSES)[number];

export function isAnalyticsStatus(value: unknown): value is AnalyticsStatus {
  return typeof value === 'string' && (ANALYTICS_STATUSES as readonly string[]).includes(value);
}

const COVERAGE_REASONS = ['pending', 'retrying', 'missed', 'no-target', 'publish-failed'] as const;
export type CoverageReason = (typeof COVERAGE_REASONS)[number];

export function isCoverageReason(value: unknown): value is CoverageReason {
  return typeof value === 'string' && (COVERAGE_REASONS as readonly string[]).includes(value);
}

export function isMetricsWindow(value: unknown): value is MetricsWindow {
  return typeof value === 'string' && (METRICS_WINDOWS as readonly string[]).includes(value);
}

export function isHistoryMetricsWindow(value: unknown): value is HistoryMetricsWindow {
  return typeof value === 'string' && (HISTORY_METRICS_WINDOWS as readonly string[]).includes(value);
}

export function isReadableMetricsWindow(value: unknown): value is ReadableMetricsWindow {
  return isMetricsWindow(value) || isHistoryMetricsWindow(value);
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LAST_24H_FILTERS = new Set(['persona', 'account', 'provider']);
const KNOWN_PARAMS = new Set(['window', 'persona', 'account', 'provider', 'post']);

export interface MetricsQuery {
  window: ReadableMetricsWindow;
  personaId: string | null;
  accountId: string | null;
  provider: SocialProvider | null;
  postId: string | null;
}

type MetricsParseResult = { ok: true; query: MetricsQuery } | { ok: false; error: string; field: string };

function readOptional(params: URLSearchParams, key: string): string | null | { error: string; field: string } {
  const all = params.getAll(key);
  if (all.length === 0) return null;
  if (all.length > 1) return { error: `Duplicate ${key} parameter.`, field: key };
  const value = all[0];
  if (value === '') return { error: `Empty ${key} parameter.`, field: key };
  if (value.length > METRICS_FILTER_MAX_LENGTH) return { error: `${key} is too long.`, field: key };
  return value;
}

export function parseMetricsQuery(params: URLSearchParams): MetricsParseResult {
  for (const key of params.keys()) {
    if (!KNOWN_PARAMS.has(key)) return { ok: false, error: `Unknown parameter: ${key}.`, field: key };
  }
  const window = readOptional(params, 'window');
  const persona = readOptional(params, 'persona');
  const account = readOptional(params, 'account');
  const provider = readOptional(params, 'provider');
  const post = readOptional(params, 'post');
  for (const value of [window, persona, account, provider, post]) {
    if (typeof value === 'object' && value !== null) return { ok: false, error: value.error, field: value.field };
  }
  if (!isReadableMetricsWindow(window)) return { ok: false, error: 'window must be 3d, 7d or 28d.', field: 'window' };
  if (typeof persona === 'string' && persona !== METRICS_NONE && !UUID.test(persona)) {
    return { ok: false, error: `persona must be a uuid or ${METRICS_NONE}.`, field: 'persona' };
  }
  if (typeof provider === 'string' && !isSocialProvider(provider)) {
    return { ok: false, error: 'Unknown provider.', field: 'provider' };
  }
  if (typeof post === 'string' && !UUID.test(post)) {
    return { ok: false, error: 'post must be a uuid.', field: 'post' };
  }
  return {
    ok: true,
    query: {
      window,
      personaId: typeof persona === 'string' ? (persona === METRICS_NONE ? persona : persona.toLowerCase()) : null,
      accountId: typeof account === 'string' ? account : null,
      provider: typeof provider === 'string' && isSocialProvider(provider) ? provider : null,
      postId: typeof post === 'string' ? post.toLowerCase() : null,
    },
  };
}

export interface Last24hQuery {
  personaId: string | null;
  accountId: string | null;
  provider: SocialProvider | null;
}

type Last24hParseResult = { ok: true; query: Last24hQuery } | { ok: false; error: string; field: string };

export function parseLast24hQuery(params: URLSearchParams): Last24hParseResult {
  for (const key of params.keys()) {
    if (!LAST_24H_FILTERS.has(key)) return { ok: false, error: `Unknown parameter: ${key}.`, field: key };
  }
  const withWindow = new URLSearchParams(params);
  withWindow.set('window', '3d');
  const parsed = parseMetricsQuery(withWindow);
  if (!parsed.ok) return parsed;
  const { personaId, accountId, provider } = parsed.query;
  return { ok: true, query: { personaId, accountId, provider } };
}

export function last24hSearchParams(query: Last24hQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.personaId !== null) params.set('persona', query.personaId);
  if (query.accountId !== null) params.set('account', query.accountId);
  if (query.provider !== null) params.set('provider', query.provider);
  return params;
}

export function metricsSearchParams(query: MetricsQuery): URLSearchParams {
  const params = new URLSearchParams({ window: query.window });
  if (query.personaId !== null) params.set('persona', query.personaId);
  if (query.accountId !== null) params.set('account', query.accountId);
  if (query.provider !== null) params.set('provider', query.provider);
  if (query.postId !== null) params.set('post', query.postId);
  return params;
}

const FAILURE_PERIODS = ['7d', '28d'] as const;
export type FailurePeriod = (typeof FAILURE_PERIODS)[number];

function isFailurePeriod(value: unknown): value is FailurePeriod {
  return typeof value === 'string' && (FAILURE_PERIODS as readonly string[]).includes(value);
}

const FAILURE_CATEGORIES = ['auth', 'rate_limit', 'provider', 'validation', 'other'] as const;
export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];

export function isFailureCategory(value: unknown): value is FailureCategory {
  return typeof value === 'string' && (FAILURE_CATEGORIES as readonly string[]).includes(value);
}

export interface PublishFailuresQuery {
  period: FailurePeriod;
  personaId: string | null;
  accountId: string | null;
  provider: SocialProvider | null;
}

type PublishFailuresParseResult =
  | { ok: true; query: PublishFailuresQuery }
  | { ok: false; error: string; field: string };

const PUBLISH_FAILURES_PARAMS = new Set(['period', 'persona', 'account', 'provider']);

export function parsePublishFailuresQuery(params: URLSearchParams): PublishFailuresParseResult {
  for (const key of params.keys()) {
    if (!PUBLISH_FAILURES_PARAMS.has(key)) return { ok: false, error: `Unknown parameter: ${key}.`, field: key };
  }
  const period = readOptional(params, 'period');
  const persona = readOptional(params, 'persona');
  const account = readOptional(params, 'account');
  const provider = readOptional(params, 'provider');
  for (const value of [period, persona, account, provider]) {
    if (typeof value === 'object' && value !== null) return { ok: false, error: value.error, field: value.field };
  }
  if (period !== null && !isFailurePeriod(period)) return { ok: false, error: 'period must be 7d or 28d.', field: 'period' };
  if (typeof persona === 'string' && persona !== METRICS_NONE && !UUID.test(persona)) {
    return { ok: false, error: `persona must be a uuid or ${METRICS_NONE}.`, field: 'persona' };
  }
  if (typeof provider === 'string' && !isSocialProvider(provider)) {
    return { ok: false, error: 'Unknown provider.', field: 'provider' };
  }
  return {
    ok: true,
    query: {
      period: period ?? '28d',
      personaId: typeof persona === 'string' ? (persona === METRICS_NONE ? persona : persona.toLowerCase()) : null,
      accountId: typeof account === 'string' ? account : null,
      provider: typeof provider === 'string' && isSocialProvider(provider) ? provider : null,
    },
  };
}

export function publishFailuresSearchParams(query: PublishFailuresQuery): URLSearchParams {
  const params = new URLSearchParams({ period: query.period });
  if (query.personaId !== null) params.set('persona', query.personaId);
  if (query.accountId !== null) params.set('account', query.accountId);
  if (query.provider !== null) params.set('provider', query.provider);
  return params;
}

export function parseRetentionCurveQuery(
  params: URLSearchParams,
): { account: string; video: string } | { error: string; field: string } {
  for (const key of params.keys()) {
    if (key !== 'account' && key !== 'video') return { error: `Unknown parameter: ${key}.`, field: key };
  }
  const account = params.getAll('account');
  const video = params.getAll('video');
  if (account.length !== 1 || video.length !== 1) {
    return {
      error: 'account and video are each required once.',
      field: account.length !== 1 ? 'account' : 'video',
    };
  }
  if (account[0] === '' || account[0].length > METRICS_FILTER_MAX_LENGTH) {
    return { error: 'Invalid account.', field: 'account' };
  }
  if (!YOUTUBE_VIDEO_ID.test(video[0])) return { error: 'Invalid video.', field: 'video' };
  return { account: account[0], video: video[0] };
}

const MetricsQueryParamsSchema = z.strictObject({
  window: z.string().optional(),
  persona: z.string().optional(),
  account: z.string().optional(),
  provider: z.string().optional(),
  post: z.string().optional(),
});

const Last24hQueryParamsSchema = z.strictObject({
  persona: z.string().optional(),
  account: z.string().optional(),
  provider: z.string().optional(),
});

const PublishFailuresQueryParamsSchema = z.strictObject({
  period: z.string().optional(),
  persona: z.string().optional(),
  account: z.string().optional(),
  provider: z.string().optional(),
});

const RetentionCurveQuerySchema = z.strictObject({
  account: z.string(),
  video: z.string(),
});

const PostCountsShape = {
  postId: z.string(),
  personaId: z.string().nullable(),
  provider: z.enum(SOCIAL_PROVIDERS),
  accountId: z.string(),
  externalId: z.string(),
  publishedAt: z.string(),
  views: z.number().nullable(),
  likes: z.number().nullable(),
  comments: z.number().nullable(),
  saves: z.number().nullable(),
};

export const MetricsRowSchema = z.object({
  ...PostCountsShape,
  analyticsViews: z.number().nullable(),
  engagedViews: z.number().nullable(),
  stayedToWatchPct: z.number().nullable(),
  averageViewDurationSeconds: z.number().nullable(),
  averageViewPercentage: z.number().nullable(),
  contentType: z.string().nullable(),
  analyticsStatus: z.enum(ANALYTICS_STATUSES).nullable(),
  provisional: z.boolean(),
  collectedAt: z.string(),
  ageHours: z.number().nullable(),
});
export type MetricsRowView = z.infer<typeof MetricsRowSchema>;

const CoverageItemSchema = z.object({
  postId: z.string(),
  personaId: z.string().nullable(),
  provider: z.enum(SOCIAL_PROVIDERS),
  accountId: z.string(),
  externalId: z.string().nullable(),
  reason: z.enum(COVERAGE_REASONS),
  publishedAt: z.string(),
  windowOpensAt: z.string(),
  windowClosesAt: z.string(),
});
export type CoverageItem = z.infer<typeof CoverageItemSchema>;

const CoverageNetworkTotalSchema = z.object({
  provider: z.enum(SOCIAL_PROVIDERS),
  collected: z.number().int().nonnegative(),
  waiting: z.number().int().nonnegative(),
  missed: z.number().int().nonnegative(),
  noTarget: z.number().int().nonnegative(),
  publishFailed: z.number().int().nonnegative(),
});
export type CoverageNetworkTotal = z.infer<typeof CoverageNetworkTotalSchema>;

export const LiveCountSchema = z.object({
  ...PostCountsShape,
  fetchedAt: z.string().nullable(),
  viewsPerDay: z.number().nullable(),
});
export type LiveCountView = z.infer<typeof LiveCountSchema>;

export const MetricsResponseSchema = z.object({
  success: z.literal(true),
  rows: z.array(MetricsRowSchema),
  live: z.array(LiveCountSchema),
  truncated: z.boolean(),
  coverage: z.array(CoverageItemSchema),
  coverageByNetwork: z.array(CoverageNetworkTotalSchema),
  coverageTruncated: z.boolean(),
  asOf: z.string().nullable(),
});
export type MetricsResponse = z.infer<typeof MetricsResponseSchema>;

const LAST_24H_BASELINES = ['reading', 'lifetime'] as const;

const Last24hRowSchema = z.object({
  ...PostCountsShape,
  baseline: z.enum(LAST_24H_BASELINES),
  collectedAt: z.string(),
  baselineCollectedAt: z.string().nullable(),
});
export type Last24hRowView = z.infer<typeof Last24hRowSchema>;

export const Last24hResponseSchema = z.object({
  success: z.literal(true),
  rows: z.array(Last24hRowSchema),
  totals: z.object({
    views: z.number(),
    engagement: z.number(),
    videos: z.number(),
    measurements: z.number(),
  }),
  skipped: z.object({
    noBaseline: z.number(),
    stale: z.number(),
  }),
  counterResets: z.number(),
  truncated: z.boolean(),
  asOf: z.string().nullable(),
});
export type Last24hResponse = z.infer<typeof Last24hResponseSchema>;

export const PERSONA_SERIES_PERIODS = ['24h', '7d', '30d'] as const;
export type PersonaSeriesPeriod = (typeof PERSONA_SERIES_PERIODS)[number];

export const PERSONA_SERIES_PERIOD_DAYS: Record<PersonaSeriesPeriod, number> = {
  '24h': 1,
  '7d': 7,
  '30d': 30,
};

export function isPersonaSeriesPeriod(value: unknown): value is PersonaSeriesPeriod {
  return typeof value === 'string' && (PERSONA_SERIES_PERIODS as readonly string[]).includes(value);
}

export interface PersonaSeriesQuery {
  personaId: string;
  period: PersonaSeriesPeriod;
}

type PersonaSeriesParseResult = { ok: true; query: PersonaSeriesQuery } | { ok: false; error: string; field: string };

const PERSONA_SERIES_PARAMS = new Set(['persona', 'period']);

export function parsePersonaSeriesQuery(params: URLSearchParams): PersonaSeriesParseResult {
  for (const key of params.keys()) {
    if (!PERSONA_SERIES_PARAMS.has(key)) return { ok: false, error: `Unknown parameter: ${key}.`, field: key };
  }
  const persona = readOptional(params, 'persona');
  if (typeof persona === 'object' && persona !== null) return { ok: false, error: persona.error, field: persona.field };
  if (typeof persona !== 'string' || !UUID.test(persona)) {
    return { ok: false, error: 'persona must be a uuid.', field: 'persona' };
  }
  const period = readOptional(params, 'period');
  if (typeof period === 'object' && period !== null) return { ok: false, error: period.error, field: period.field };
  if (!isPersonaSeriesPeriod(period)) return { ok: false, error: 'period must be 24h, 7d or 30d.', field: 'period' };
  return { ok: true, query: { personaId: persona.toLowerCase(), period } };
}

export function personaSeriesSearchParams(query: PersonaSeriesQuery): URLSearchParams {
  return new URLSearchParams({ persona: query.personaId, period: query.period });
}

const PersonaSeriesQueryParamsSchema = z.strictObject({
  persona: z.string().optional(),
  period: z.string().optional(),
});

const PersonaSeriesNetworkSchema = z.object({
  provider: z.enum(SOCIAL_PROVIDERS),
  views: z.array(z.number().nullable()),
  interactions: z.array(z.number().nullable()),
});
export type PersonaSeriesNetworkView = z.infer<typeof PersonaSeriesNetworkSchema>;

const PersonaSeriesPostSchema = z.object({
  postId: z.string(),
  provider: z.enum(SOCIAL_PROVIDERS),
  externalId: z.string(),
  publishedAt: z.string(),
  title: z.string().nullable(),
  views: z.number(),
});
export type PersonaSeriesPostView = z.infer<typeof PersonaSeriesPostSchema>;

const PersonaSeriesWhopSchema = z.object({
  connected: z.boolean(),
  sales: z.array(z.number().int().nonnegative()),
  totalSales: z.number().int().nonnegative(),
  revenue: z.array(z.object({ currency: z.string(), gross: z.string() })),
});
export type PersonaSeriesWhopView = z.infer<typeof PersonaSeriesWhopSchema>;

export const PersonaSeriesResponseSchema = z.object({
  success: z.literal(true),
  period: z.enum(PERSONA_SERIES_PERIODS),
  days: z.array(z.string()),
  networks: z.array(PersonaSeriesNetworkSchema),
  posts: z.array(PersonaSeriesPostSchema),
  whop: PersonaSeriesWhopSchema,
});
export type PersonaSeriesResponse = z.infer<typeof PersonaSeriesResponseSchema>;

const RetentionPointSchema = z.object({
  ratio: z.number(),
  audienceWatchRatio: z.number(),
  relativeRetentionPerformance: z.number().nullable(),
});
export type RetentionPoint = z.infer<typeof RetentionPointSchema>;

const RetentionDropSchema = z.object({
  atRatio: z.number(),
  atSeconds: z.number().nullable(),
  fromWatch: z.number(),
  toWatch: z.number(),
  phase: z.enum(RETENTION_DROP_PHASES),
});
export type RetentionDrop = z.infer<typeof RetentionDropSchema>;

export const RetentionCurveResponseSchema = z.object({
  success: z.literal(true),
  points: z.array(RetentionPointSchema),
  drop: RetentionDropSchema.nullable(),
  startDate: z.string(),
  endDate: z.string(),
  provisional: z.boolean(),
});
export type RetentionCurveResponse = z.infer<typeof RetentionCurveResponseSchema>;

const PublishFailureBarSchema = z.object({
  provider: z.enum(SOCIAL_PROVIDERS).nullable(),
  category: z.enum(FAILURE_CATEGORIES),
  count: z.number().int().nonnegative(),
  cumulativePct: z.number().nonnegative(),
});
export type PublishFailureBar = z.infer<typeof PublishFailureBarSchema>;

export const PublishFailuresResponseSchema = z.object({
  success: z.literal(true),
  period: z.enum(FAILURE_PERIODS),
  bars: z.array(PublishFailureBarSchema),
  total: z.number().int().nonnegative(),
  truncated: z.boolean(),
});
export type PublishFailuresResponse = z.infer<typeof PublishFailuresResponseSchema>;

export const listMetrics = defineEndpoint({
  method: 'GET',
  path: '/api/metrics',
  query: MetricsQueryParamsSchema,
  response: MetricsResponseSchema,
});

export const getRetentionCurve = defineEndpoint({
  method: 'GET',
  path: '/api/metrics/retention-curve',
  query: RetentionCurveQuerySchema,
  response: RetentionCurveResponseSchema,
});

export const getLast24hMetrics = defineEndpoint({
  method: 'GET',
  path: '/api/metrics/last-24h',
  query: Last24hQueryParamsSchema,
  response: Last24hResponseSchema,
});

export const getPersonaSeriesMetrics = defineEndpoint({
  method: 'GET',
  path: '/api/metrics/persona-series',
  query: PersonaSeriesQueryParamsSchema,
  response: PersonaSeriesResponseSchema,
});

export const getPublishFailures = defineEndpoint({
  method: 'GET',
  path: '/api/metrics/publish-failures',
  query: PublishFailuresQueryParamsSchema,
  response: PublishFailuresResponseSchema,
});
