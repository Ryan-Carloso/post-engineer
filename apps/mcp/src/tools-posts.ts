import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import { getLast24hMetrics, getPersonaSummary, getPost, getPostMetrics, getPublishFailures, getYouTubeRetentionCurve, listPostsInRange } from './client-posts.js';
import type { PersonaSeriesQuery, PersonaSeriesResponse } from './contracts/persona-series.js';
import { postImageSources } from './image-sources.js';
import { ListPostsSchema } from './schedule-shapes.js';
import {
  METRICS_COVERAGE_DEFAULT,
  METRICS_FILTER_MAX_LENGTH,
  METRICS_NONE,
  METRICS_PROVIDERS,
  METRICS_ROWS_DEFAULT,
  METRICS_ROWS_MAX,
  METRICS_WINDOWS,
  YOUTUBE_VIDEO_ID,
} from './limits.js';
import { resolveAccountRef, resolvePersonaRef } from './refs.js';
import { getErrorMessage } from './errors.js';
import { presentPostList, presentPostRange } from './response-shape.js';
import { presentSlotDetail } from './slot-detail-present.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const GetPostShape = {
  postId: z
    .string()
    .min(1, 'postId is required')
    .describe('The post id (postId from posts (action: list) or publish_video (action: publish_existing)); slotId and id are accepted as aliases.'),
};

export const GetPostSchema = z.object(GetPostShape);

const metricsFilter = z.string().min(1).max(METRICS_FILTER_MAX_LENGTH);

const queryPersona = metricsFilter
  .refine((value) => value === METRICS_NONE || UUID.test(value), {
    message: `persona must be a uuid or ${METRICS_NONE}`,
  })
  .optional();

const personaRef = metricsFilter
  .optional()
  .describe(`Optional persona filter: a persona name or id, or ${METRICS_NONE} for posts with no persona.`);

export const GetPostMetricsShape = {
  window: z
    .enum(METRICS_WINDOWS)
    .describe(
      'Snapshot window: 3d (three days after publishing), 7d (first week) or 28d (four weeks; YouTube Analytics values are final). Also live: the saved count of up to 50 recent posts, each with fetchedAt and viewsPerDay; if over an hour old, it is read again after the answer.',
    ),
  postId: metricsFilter.regex(UUID, 'postId must be a UUID').optional().describe('Only this post (postId from posts (action: list)): its rows, live count and coverage. Omit for every post.'),
  persona: personaRef,
  account: metricsFilter
    .optional()
    .describe('Optional publishing account filter: an account name or id from accounts (action: list).'),
  provider: z.enum(METRICS_PROVIDERS).optional().describe('Network filter.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(METRICS_ROWS_MAX)
    .optional()
    .describe(`How many rows to return, most recent first (default ${METRICS_ROWS_DEFAULT}, max ${METRICS_ROWS_MAX}). rowsTotal says how many matched.`),
};

export const GetPostMetricsSchema = z.object({
  window: GetPostMetricsShape.window,
  persona: queryPersona,
  account: GetPostMetricsShape.account,
  provider: GetPostMetricsShape.provider,
  postId: GetPostMetricsShape.postId,
});

export const GetPublishFailuresShape = {
  period: z
    .enum(['7d', '28d'])
    .optional()
    .describe('Failure window: 7d (last week) or 28d (last four weeks, the default).'),
  persona: personaRef,
  account: GetPostMetricsShape.account,
  provider: GetPostMetricsShape.provider,
};

export const GetPublishFailuresSchema = z.object({
  period: GetPublishFailuresShape.period,
  persona: queryPersona,
  account: GetPostMetricsShape.account,
  provider: GetPostMetricsShape.provider,
});

export const GetPersonaSummaryShape = {
  persona: metricsFilter.describe(
    'The persona to summarize: a persona name or id from personas (action: list). Required: the summary covers exactly one persona.',
  ),
  period: z
    .enum(['7d', '30d', 'custom'])
    .optional()
    .describe('Summary period: 7d (last week, the default), 30d (last four weeks), or custom with from and to.'),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'from must be a YYYY-MM-DD date')
    .optional()
    .describe('First day (YYYY-MM-DD), required with period custom.'),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'to must be a YYYY-MM-DD date')
    .optional()
    .describe('Last day (YYYY-MM-DD), required with period custom.'),
};

export const GetPersonaSummarySchema = z
  .object({
    persona: metricsFilter.refine((value) => UUID.test(value), { message: 'persona must be a uuid' }),
    period: GetPersonaSummaryShape.period,
    from: GetPersonaSummaryShape.from,
    to: GetPersonaSummaryShape.to,
  })
  .refine(
    (value) =>
      value.period === 'custom'
        ? value.from !== undefined && value.to !== undefined
        : value.from === undefined && value.to === undefined,
    {
      message: 'period custom needs both from and to, and from/to need period custom',
      path: ['period'],
    },
  );

export const GetLast24hMetricsShape = {
  persona: personaRef,
  account: GetPostMetricsShape.account,
  provider: GetPostMetricsShape.provider,
};

export const GetLast24hMetricsSchema = z.object({
  persona: queryPersona,
  account: GetPostMetricsShape.account,
  provider: GetPostMetricsShape.provider,
});

export const GetYouTubeRetentionCurveShape = {
  postId: z
    .string()
    .regex(UUID, 'postId must be a UUID')
    .optional()
    .describe('The post whose curve you want: the server reads its account and video from the metrics row, so no second call is needed. Pass this, or both account and video.'),
  account: metricsFilter
    .optional()
    .describe('The YouTube account id (channel id) the video was published on: accountId from insights (action: post_metrics) rows. Required unless postId is given.'),
  video: z
    .string()
    .regex(YOUTUBE_VIDEO_ID, 'video must be a YouTube video id')
    .optional()
    .describe('The YouTube video id: externalId from a youtube insights (action: post_metrics) row. Required unless postId is given.'),
};

export const GetYouTubeRetentionCurveSchema = z
  .object(GetYouTubeRetentionCurveShape)
  .refine((value) => value.postId !== undefined || (value.account !== undefined && value.video !== undefined), {
    message: 'pass postId, or both account and video: posts (action: list) gives the postId',
    path: ['postId'],
  });

type PersonaQuery = { persona?: string; account?: string; provider?: string };

type ShapeArgs<TShape extends Record<string, z.ZodType>> = z.infer<z.ZodObject<TShape>>;
export type GetPostMetricsArgs = ShapeArgs<typeof GetPostMetricsShape>;
export type GetLast24hMetricsArgs = ShapeArgs<typeof GetLast24hMetricsShape>;
export type GetPublishFailuresArgs = ShapeArgs<typeof GetPublishFailuresShape>;
export type GetPersonaSummaryArgs = ShapeArgs<typeof GetPersonaSummaryShape>;

type ResolvedQuery<TSchema extends z.ZodType> = { kind: 'ok'; value: z.infer<TSchema> } | { kind: 'response'; response: McpToolResponse };

async function resolveMetricsQuery<TSchema extends z.ZodType>(client: PostEngineerClient, schema: TSchema, args: PersonaQuery, tool: string, action: string): Promise<ResolvedQuery<TSchema>> {
  const preliminaryArgs =
    args.persona !== undefined && args.persona !== METRICS_NONE && !UUID.test(args.persona)
      ? { ...args, persona: '00000000-0000-4000-8000-000000000000' }
      : args;
  const preliminary = schema.safeParse(preliminaryArgs);
  if (!preliminary.success) {
    const problems = preliminary.error.issues.map((issue) => `${issue.path.map(String).join('.') || '(input)'}: ${issue.message}`).join('; ');
    return { kind: 'response', response: { content: [{ type: 'text', text: `Error in ${tool} · ${action}: ${problems}` }], isError: true } };
  }
  let persona: string | undefined = args.persona;
  if (persona !== undefined && persona !== METRICS_NONE && !UUID.test(persona)) {
    const outcome = await resolvePersonaRef(client, persona);
    if (outcome.kind === 'response') return outcome;
    persona = outcome.value.id;
  }
  let account: string | undefined = args.account;
  if (account !== undefined) {
    const outcome = await resolveAccountRef(client, account, args.provider);
    if (outcome.kind === 'response') return outcome;
    account = outcome.value.id;
  }
  const parsed = schema.safeParse({ ...args, persona, account });
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.map(String).join('.') || '(input)'}: ${issue.message}`).join('; ');
    return { kind: 'response', response: { content: [{ type: 'text', text: `Error in ${tool} · ${action}: ${problems}` }], isError: true } };
  }
  return { kind: 'ok', value: parsed.data };
}

interface PostMetricsView {
  rows: Array<{ postId: string }>;
  live: Array<{ postId: string }>;
  coverage: Array<{ postId: string }>;
}

function presentPostMetrics<TResponse extends PostMetricsView>(
  response: TResponse,
  postId: string | undefined,
  limit: number | undefined,
  coverageLimit: number = METRICS_COVERAGE_DEFAULT,
) {
  const only = <TEntry extends { postId: string }>(entries: readonly TEntry[]) =>
    postId === undefined ? [...entries] : entries.filter((entry) => entry.postId === postId);
  const rows = only(response.rows);
  const coverage = only(response.coverage);
  return {
    ...response,
    rows: rows.slice(0, limit ?? METRICS_ROWS_DEFAULT),
    rowsTotal: rows.length,
    live: only(response.live),
    coverage: coverage.slice(0, coverageLimit),
    coverageTotal: coverage.length,
  };
}

export async function handleGetPost(
  client: PostEngineerClient,
  args: z.infer<typeof GetPostSchema>,
): Promise<McpToolResponse> {
  let raw: Awaited<ReturnType<typeof getPost>> | undefined;
  return handleLibraryCall(
    'posts',
    'get',
    async () => {
      raw = await getPost(client, args.postId);
      return presentSlotDetail(raw);
    },
    undefined,
    () => (raw === undefined ? [] : postImageSources(raw)),
    { baseUrl: client.baseUrl, maxImages: 2 },
  );
}

export async function handleGetPostMetrics(
  client: PostEngineerClient,
  args: GetPostMetricsArgs,
): Promise<McpToolResponse> {
  const query = await resolveMetricsQuery(client, GetPostMetricsSchema, args, 'insights', 'post_metrics');
  if (query.kind === 'response') return query.response;
  return handleLibraryCall(
    'insights',
    'post_metrics',
    async () => presentPostMetrics(await getPostMetrics(client, query.value), args.postId?.toLowerCase(), args.limit),
  );
}

export async function handleGetYouTubeRetentionCurve(
  client: PostEngineerClient,
  args: z.infer<typeof GetYouTubeRetentionCurveSchema>,
): Promise<McpToolResponse> {
  return handleLibraryCall('insights', 'retention_curve', async () => {
    let { account, video } = args;
    const postId = args.postId?.toLowerCase();
    if (postId !== undefined && (account === undefined || video === undefined)) {
      const metrics = await getPostMetrics(client, { window: '28d', postId });
      const row = metrics.rows.find((entry) => entry.postId === postId && entry.provider === 'youtube');
      if (row === undefined) {
        throw new Error(
          `no YouTube metrics row for postId "${postId}": pass account and video instead, with video = the externalId of that youtube row in insights (action: post_metrics)`,
        );
      }
      account = account ?? row.accountId;
      video = video ?? row.externalId;
    }
    if (account === undefined || video === undefined) {
      throw new Error('pass postId, or both account and video: posts (action: list) gives the postId');
    }
    return getYouTubeRetentionCurve(client, { account, video });
  });
}

type PostRow = Record<string, unknown>;

async function scheduleOwners(
  client: PostEngineerClient,
): Promise<{
  owners: Map<string, { personaId?: string; persona?: string }>;
  personas: Map<string, string>;
  listingError: unknown;
}> {
  const owners = new Map<string, { personaId?: string; persona?: string }>();
  const personas = new Map<string, string>();
  let listingError: unknown = null;
  try {
    if (typeof client.listSchedules !== 'function' || typeof client.listPersonas !== 'function') {
      return { owners, personas, listingError };
    }
    const [schedules, listing] = await Promise.all([client.listSchedules(), client.listPersonas()]);
    for (const persona of listing.personas) personas.set(persona.id, persona.name);
    for (const schedule of schedules.schedules) {
      const personaId = schedule.persona_id ?? undefined;
      owners.set(schedule.id, { personaId, persona: personaId === undefined ? undefined : personas.get(personaId) });
    }
  } catch (error) {
    listingError = error;
  }
  return { owners, personas, listingError };
}

function rowsOf(listing: Record<string, unknown>): PostRow[] {
  const rows: PostRow[] = [];
  for (const key of ['upcoming', 'recent', 'posts'] as const) {
    const value = listing[key];
    if (Array.isArray(value)) rows.push(...(value as PostRow[]));
  }
  return rows;
}
export function resolveWantedPersona(
  wanted: string,
  personas: ReadonlyMap<string, string>,
  listingError: unknown = null,
): { personaId: string; persona: string } {
  const match = [...personas].find(([id, name]) => id === wanted || name.toLowerCase() === wanted.toLowerCase());
  if (match === undefined) {
    if (listingError !== null) {
      throw new Error(
        `listing personas to resolve "${wanted}" failed: ${getErrorMessage(listingError)}. Call personas (action: list) directly and pass the persona id.`,
      );
    }
    throw new Error(
      `unknown persona "${wanted}". personas (action: list) shows them: ${[...personas].map(([, name]) => name).join(', ') || 'none yet'}.`,
    );
  }
  return { personaId: match[0], persona: match[1] };
}

function labelPersonaListing(
  listing: Record<string, unknown>,
  personaId: string,
  persona: string,
): Record<string, unknown> {
  let kept = 0;
  for (const key of ['upcoming', 'recent', 'posts'] as const) {
    const value = listing[key];
    if (!Array.isArray(value)) continue;
    kept += value.length;
    if (key !== 'posts') listing[`${key}Total`] = value.length;
  }
  listing.persona = persona;
  listing.personaId = personaId;
  listing.rowsTotal = kept;
  return listing;
}

export async function handleListPosts(client: PostEngineerClient, args: unknown): Promise<McpToolResponse> {
  const parsed = ListPostsSchema.safeParse(args);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join('; ');
    return { content: [{ type: 'text', text: `Error in posts · list: ${message}` }], isError: true };
  }
  const { from, to, limit, persona: wanted } = parsed.data;
  return handleLibraryCall('posts', 'list', async () => {
    const { owners, personas, listingError } = await scheduleOwners(client);
    const resolved = wanted === undefined ? undefined : resolveWantedPersona(wanted, personas, listingError);
    const raw = from !== undefined && to !== undefined
      ? await listPostsInRange(client, { from, to, personaId: resolved?.personaId }).then(presentPostRange)
      : await client.listPosts(limit, resolved?.personaId).then(presentPostList);
    const listing = raw as unknown as Record<string, unknown>;
    for (const key of ['upcoming', 'recent'] as const) {
      const value = listing[key];
      if (Array.isArray(value)) listing[`${key}Total`] = value.length;
    }
    const rows = rowsOf(listing);
    for (const row of rows) {
      const owner = owners.get(String(row.scheduleId));
      if (owner === undefined) continue;
      if (owner.personaId !== undefined) row.personaId = owner.personaId;
      if (owner.persona !== undefined) row.persona = owner.persona;
    }
    if (resolved === undefined) return listing;
    return labelPersonaListing(listing, resolved.personaId, resolved.persona);
  });
}

export async function handleGetPublishFailures(
  client: PostEngineerClient,
  args: GetPublishFailuresArgs,
): Promise<McpToolResponse> {
  const query = await resolveMetricsQuery(client, GetPublishFailuresSchema, args, 'insights', 'publish_failures');
  if (query.kind === 'response') return query.response;
  return handleLibraryCall('insights', 'publish_failures', () => getPublishFailures(client, query.value));
}

export async function handleGetLast24hMetrics(
  client: PostEngineerClient,
  args: GetLast24hMetricsArgs,
): Promise<McpToolResponse> {
  const query = await resolveMetricsQuery(client, GetLast24hMetricsSchema, args, 'insights', 'last_day');
  if (query.kind === 'response') return query.response;
  return handleLibraryCall('insights', 'last_day', () => getLast24hMetrics(client, query.value));
}

function sumIgnoringNulls(values: readonly (number | null)[]): number {
  return values.reduce<number>((total, value) => (value === null ? total : total + value), 0);
}

function presentPersonaSummary(response: PersonaSeriesResponse) {
  const networkTotals = response.networks.map((network) => ({
    provider: network.provider,
    views: sumIgnoringNulls(network.views),
    interactions: sumIgnoringNulls(network.interactions),
  }));
  return {
    ...response,
    networkTotals,
    totals: {
      views: networkTotals.reduce((total, network) => total + network.views, 0),
      interactions: networkTotals.reduce((total, network) => total + network.interactions, 0),
      whopSales: response.whop.totalSales,
    },
  };
}

export async function handleGetPersonaSummary(
  client: PostEngineerClient,
  args: GetPersonaSummaryArgs,
): Promise<McpToolResponse> {
  const query = await resolveMetricsQuery(client, GetPersonaSummarySchema, args, 'insights', 'persona_summary');
  if (query.kind === 'response') return query.response;
  const { persona, period, from, to } = query.value;
  const summaryQuery: PersonaSeriesQuery =
    period === 'custom' && from !== undefined && to !== undefined
      ? { personaId: persona, period: 'custom', from, to }
      : { personaId: persona, period: period === '30d' ? '30d' : '7d' };
  return handleLibraryCall('insights', 'persona_summary', async () =>
    presentPersonaSummary(await getPersonaSummary(client, summaryQuery)),
  );
}
