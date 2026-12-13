import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import { getLast24hMetrics, getPost, getPostMetrics, getYouTubeRetentionCurve, listPostsInRange } from './client-posts.js';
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
import { resolvePersonaRef } from './refs.js';
import { presentPostList, presentPostRange } from './response-shape.js';
import { presentSlotDetail } from './slot-detail-present.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const GetPostShape = {
  slotId: z
    .string()
    .min(1, 'slotId is required')
    .describe(
      'The slot id of the post: slotId from posts (action: list), or one from publish_video (action: publish_existing). Also accepted as id; postId is a pipeline post, not a slot.',
    ),
};

export const GetPostSchema = z.object(GetPostShape);

const metricsFilter = z.string().min(1).max(METRICS_FILTER_MAX_LENGTH);

/** What the API takes: a persona id, or the sentinel for posts with no persona. */
const queryPersona = metricsFilter
  .refine((value) => value === METRICS_NONE || UUID.test(value), {
    message: `persona must be a uuid or ${METRICS_NONE}`,
  })
  .optional();

/** What the caller sends: a persona name or id (resolved to its id before the API is called), or the sentinel. */
const personaRef = metricsFilter
  .optional()
  .describe(`Optional persona filter: a persona name or id, or ${METRICS_NONE} for posts with no persona.`);

export const GetPostMetricsShape = {
  window: z
    .enum(METRICS_WINDOWS)
    .describe(
      'Snapshot window: 3d (three days after publishing), 7d (first week) or 28d (four weeks; YouTube Analytics values are final). The answer also carries live: the current count of up to 50 recent posts, each with fetchedAt and viewsPerDay, read again at most once an hour.',
    ),
  slotId: metricsFilter.optional().describe('Only this post (slotId from posts (action: list), or from posts (action: get)): its rows, live count and coverage items. Omit for every post. Every row in the answer carries this same slotId.'),
  persona: personaRef,
  account: metricsFilter
    .optional()
    .describe('Optional publishing account id filter (the account ids from accounts (action: list)).'),
  provider: z.enum(METRICS_PROVIDERS).optional().describe('Optional network filter.'),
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
});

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
  slotId: z
    .string()
    .min(1)
    .optional()
    .describe('The post whose curve you want: the server reads its account and video from the metrics row, so no second call is needed. Pass this, or both account and video.'),
  account: metricsFilter
    .optional()
    .describe('The YouTube account id (channel id) the video was published on: accountId from insights (action: post_metrics) rows. Required unless slotId is given.'),
  video: z
    .string()
    .regex(YOUTUBE_VIDEO_ID, 'video must be a YouTube video id')
    .optional()
    .describe('The YouTube video id: externalId from a youtube insights (action: post_metrics) row. Required unless slotId is given.'),
};

export const GetYouTubeRetentionCurveSchema = z
  .object(GetYouTubeRetentionCurveShape)
  .refine((value) => value.slotId !== undefined || (value.account !== undefined && value.video !== undefined), {
    message: 'pass slotId, or both account and video: posts (action: list) gives the slotId',
    path: ['slotId'],
  });

type PersonaQuery = { persona?: string | undefined; account?: string | undefined; provider?: string | undefined };

type ShapeArgs<TShape extends Record<string, z.ZodType>> = z.infer<z.ZodObject<TShape>>;
export type GetPostMetricsArgs = ShapeArgs<typeof GetPostMetricsShape>;
export type GetLast24hMetricsArgs = ShapeArgs<typeof GetLast24hMetricsShape>;

type ResolvedQuery<TSchema extends z.ZodType> = { kind: 'ok'; value: z.infer<TSchema> } | { kind: 'response'; response: McpToolResponse };

/** Turns the caller's persona filter into the id the API takes; a name that matches nothing is an error that names the fix. */
async function resolveMetricsQuery<TSchema extends z.ZodType>(client: PostEngineerClient, schema: TSchema, args: PersonaQuery, verb: string): Promise<ResolvedQuery<TSchema>> {
  let persona: string | undefined = args.persona;
  if (persona !== undefined && persona !== METRICS_NONE && !UUID.test(persona)) {
    const outcome = await resolvePersonaRef(client, persona);
    if (outcome.kind === 'response') return outcome;
    persona = outcome.value.id;
  }
  const parsed = schema.safeParse({ ...args, persona });
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.map(String).join('.') || '(input)'}: ${issue.message}`).join('; ');
    return { kind: 'response', response: { content: [{ type: 'text', text: `Error ${verb}: ${problems}` }], isError: true } };
  }
  return { kind: 'ok', value: parsed.data };
}

interface PostMetricsView {
  rows: Array<{ postId: string }>;
  live: Array<{ postId: string }>;
  coverage: Array<{ postId: string }>;
}

/** The answer speaks the same name the caller sends: the API row's `postId` is the `slotId`. */
function asSlotId<TEntry extends { postId: string }>(entry: TEntry): Omit<TEntry, 'postId'> & { slotId: string } {
  const { postId, ...rest } = entry;
  return { ...rest, slotId: postId };
}

/**
 * Keeps a metrics answer small enough to read: one post when a slotId is given,
 * and no more rows and coverage items than the caller asked for.
 */
export function presentPostMetrics<TResponse extends PostMetricsView>(
  response: TResponse,
  slotId: string | undefined,
  limit: number | undefined,
  coverageLimit: number = METRICS_COVERAGE_DEFAULT,
) {
  const only = <TEntry extends { postId: string }>(entries: readonly TEntry[]) =>
    (slotId === undefined ? [...entries] : entries.filter((entry) => entry.postId === slotId)).map(asSlotId);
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
  return handleLibraryCall(() => getPost(client, args.slotId).then(presentSlotDetail), 'getting post');
}

export async function handleGetPostMetrics(
  client: PostEngineerClient,
  args: GetPostMetricsArgs,
): Promise<McpToolResponse> {
  const query = await resolveMetricsQuery(client, GetPostMetricsSchema, args, 'getting post metrics');
  if (query.kind === 'response') return query.response;
  return handleLibraryCall(
    async () => presentPostMetrics(await getPostMetrics(client, query.value), args.slotId, args.limit),
    'getting post metrics',
  );
}

export async function handleGetYouTubeRetentionCurve(
  client: PostEngineerClient,
  args: z.infer<typeof GetYouTubeRetentionCurveSchema>,
): Promise<McpToolResponse> {
  return handleLibraryCall(async () => {
    let { account, video } = args;
    if (args.slotId !== undefined && (account === undefined || video === undefined)) {
      const metrics = await getPostMetrics(client, { window: '28d' });
      const row = metrics.rows.find((entry) => entry.postId === args.slotId && entry.provider === 'youtube');
      if (row === undefined) {
        throw new Error(
          `no YouTube metrics row for slotId "${args.slotId}": pass account and video instead, with video = the externalId of that youtube row in insights (action: post_metrics)`,
        );
      }
      account = account ?? row.accountId;
      video = video ?? row.externalId;
    }
    if (account === undefined || video === undefined) {
      throw new Error('pass slotId, or both account and video: posts (action: list) gives the slotId');
    }
    return getYouTubeRetentionCurve(client, { account, video });
  }, 'getting YouTube retention curve');
}

type PostRow = Record<string, unknown>;

/** Who owns each schedule, so a post row can name its persona instead of only its scheduleId. */
async function scheduleOwners(client: PostEngineerClient): Promise<Map<string, { personaId?: string; persona?: string }>> {
  const owners = new Map<string, { personaId?: string; persona?: string }>();
  try {
    if (typeof client.listSchedules !== 'function' || typeof client.listPersonas !== 'function') return owners;
    const [schedules, personas] = await Promise.all([client.listSchedules(), client.listPersonas()]);
    const names = new Map(personas.personas.map((persona) => [persona.id, persona.name]));
    for (const schedule of schedules.schedules) {
      const personaId = schedule.persona_id ?? undefined;
      owners.set(schedule.id, { personaId, persona: personaId === undefined ? undefined : names.get(personaId) });
    }
  } catch {
    // A listing that cannot read the schedules still answers: the rows keep their scheduleId.
  }
  return owners;
}

function rowsOf(listing: Record<string, unknown>): PostRow[] {
  const rows: PostRow[] = [];
  for (const key of ['upcoming', 'recent', 'slots'] as const) {
    const value = listing[key];
    if (Array.isArray(value)) rows.push(...(value as PostRow[]));
  }
  return rows;
}

export async function handleListPosts(client: PostEngineerClient, args: unknown): Promise<McpToolResponse> {
  const parsed = ListPostsSchema.safeParse(args);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join('; ');
    return { content: [{ type: 'text', text: `Error listing posts: ${message}` }], isError: true };
  }
  const { from, to, limit, persona: wanted } = parsed.data;
  return handleLibraryCall(async () => {
    const raw = from !== undefined && to !== undefined
      ? await listPostsInRange(client, { from, to }).then(presentPostRange)
      : await client.listPosts(limit).then(presentPostList);
    const listing = raw as unknown as Record<string, unknown>;
    for (const key of ['upcoming', 'recent'] as const) {
      const value = listing[key];
      if (Array.isArray(value)) listing[`${key}Total`] = value.length;
    }
    const owners = await scheduleOwners(client);
    const rows = rowsOf(listing);
    for (const row of rows) {
      const owner = owners.get(String(row.scheduleId));
      if (owner === undefined) continue;
      if (owner.personaId !== undefined) row.personaId = owner.personaId;
      if (owner.persona !== undefined) row.persona = owner.persona;
    }
    if (wanted === undefined) return listing;
    const personas = new Map<string, string>();
    for (const owner of owners.values()) {
      if (owner.personaId !== undefined && owner.persona !== undefined) personas.set(owner.personaId, owner.persona);
    }
    const match = [...personas].find(([id, name]) => id === wanted || name.toLowerCase() === wanted.toLowerCase());
    if (match === undefined) {
      throw new Error(
        `unknown persona "${wanted}". personas (action: list) shows them: ${[...personas].map(([, name]) => name).join(', ') || 'none yet'}.`,
      );
    }
    const [personaId] = match;
    let kept = 0;
    for (const key of ['upcoming', 'recent', 'slots'] as const) {
      const value = listing[key];
      if (!Array.isArray(value)) continue;
      const filtered = (value as PostRow[]).filter((row) => row.personaId === personaId);
      kept += filtered.length;
      listing[key] = filtered;
    }
    listing.persona = match[1];
    listing.personaId = personaId;
    listing.rowsTotal = kept;
    return listing;
  }, 'listing posts');
}

export async function handleGetLast24hMetrics(
  client: PostEngineerClient,
  args: GetLast24hMetricsArgs,
): Promise<McpToolResponse> {
  const query = await resolveMetricsQuery(client, GetLast24hMetricsSchema, args, 'getting the last YouTube day metrics');
  if (query.kind === 'response') return query.response;
  return handleLibraryCall(() => getLast24hMetrics(client, query.value), 'getting the last YouTube day metrics');
}
