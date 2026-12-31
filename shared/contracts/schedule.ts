import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';
import { FIRST_COMMENT_MAX_LENGTH } from './first-comment.js';
import { PUBLISH_DESCRIPTION_MAX_LENGTH, PUBLISH_TITLE_MAX_LENGTH } from './publish-limits.js';
import {
  NativeAccountSchema,
  PublishLinkSchema,
  PublishProviderFailureSchema,
  PublishUserNoticeSchema,
  SlotDetailSchema,
  SlotMediaSchema,
} from './posts.js';
import { SLOT_STATUSES } from './slot-lifecycle.js';

export const SCHEDULE_MODES = ['native', 'site'] as const;
export type ScheduleMode = (typeof SCHEDULE_MODES)[number];
export const ScheduleModeSchema = z.enum(SCHEDULE_MODES);

export function isScheduleMode(value: unknown): value is ScheduleMode {
  return typeof value === 'string' && (SCHEDULE_MODES as readonly string[]).includes(value);
}

export const ScheduleRowSchema = z.object({
  id: z.string(),
  persona_id: z.string().nullable(),
  providers: z.array(z.string()),
  youtube_account_ids: z.array(z.string()),
  instagram_account_ids: z.array(z.string()),
  linkedin_account_ids: z.array(z.string()),
  bluesky_account_ids: z.array(z.string()),
  threads_account_ids: z.array(z.string()),
  facebook_account_ids: z.array(z.string()),
  pinterest_account_ids: z.array(z.string()),
  pinterest_board_id: z.string().nullable(),
  threespeak_account_ids: z.array(z.string()),
  fanvue_account_ids: z.array(z.string()),
  telegram_account_ids: z.array(z.string()),
  tumblr_account_ids: z.array(z.string()),
  ghost_account_ids: z.array(z.string()),
  wordpress_account_ids: z.array(z.string()),
  blogger_account_ids: z.array(z.string()),
  mastodon_account_ids: z.array(z.string()),
  devto_account_ids: z.array(z.string()),
  hashnode_account_ids: z.array(z.string()),
  days_of_week: z.array(z.number()).nullable(),
  start_hour: z.number().nullable(),
  end_hour: z.number().nullable(),
  posts_per_day: z.number(),
  timezone: z.string(),
  active: z.boolean(),
  created_at: z.string(),
  publish_mode: z.enum(['scheduled', 'asap']),
});

export const ListSchedulesResponseSchema = z.object({
  success: z.literal(true),
  schedules: z.array(ScheduleRowSchema),
  total: z.number().int().min(0).optional(),
  nextBefore: z.string().nullable().optional(),
});

export function parseCancelScheduleQuery(params: URLSearchParams):
  | { ok: true; query: { id: string } }
  | { ok: false; error: string } {
  const id = params.get('id');
  if (!id) {
    return { ok: false, error: 'id query param is required.' };
  }
  return { ok: true, query: { id } };
}

export const CancelScheduleResponseSchema = z.object({
  success: z.literal(true),
  cancelledSlotIds: z.array(z.string()),
});

const CancelSchedulePreviewResponseSchema = z.object({
  success: z.literal(true),
  schedule: z.object({
    id: z.string(),
    persona: z.object({ id: z.string(), name: z.string() }).nullable(),
    providers: z.array(z.string()),
    publishMode: z.enum(['scheduled', 'asap']),
  }),
  counts: z.object({
    cancellable: z.number(),
    publishing: z.number(),
    published: z.number(),
    failed: z.number(),
    expired: z.number(),
    total: z.number(),
  }),
  posts: z.array(
    z.object({
      id: z.string(),
      publishAt: z.string(),
      status: z.string(),
      title: z.string().nullable(),
    }),
  ),
  postsTotal: z.number(),
});

export const CANCEL_PREVIEW_POSTS_LIMIT = 10;

const STATUS_LIMIT_DEFAULT = 10;
const STATUS_LIMIT_MAX = 500;

export function parseStatusLimit(value: string | null): number {
  if (value === null || !/^\d+$/.test(value)) return STATUS_LIMIT_DEFAULT;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 1) return STATUS_LIMIT_DEFAULT;
  return Math.min(parsed, STATUS_LIMIT_MAX);
}

export type PersonaIdValueKind = 'empty' | 'name-like' | 'uuid-like';

type PersonaParseResult =
  | { kind: 'none' }
  | { kind: 'persona'; personaId: string }
  | { kind: 'error'; message: string; valueKind: PersonaIdValueKind; length: number };

const PERSONA_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function personaIdValueKind(personaId: string): PersonaIdValueKind {
  if (personaId.length === 0) return 'empty';
  if (personaId.includes('-')) return 'uuid-like';
  return 'name-like';
}

export function parseStatusPersonaId(params: URLSearchParams): PersonaParseResult {
  const personaId = params.get('personaId');
  if (personaId === null) return { kind: 'none' };
  if (!PERSONA_UUID.test(personaId)) {
    return {
      kind: 'error',
      message: 'personaId must be a UUID.',
      valueKind: personaIdValueKind(personaId),
      length: personaId.length,
    };
  }
  return { kind: 'persona', personaId: personaId.toLowerCase() };
}

export const SCHEDULE_LIST_MAX_LIMIT = 100;

export function scheduleCursor(row: { created_at: string; id: string }): string {
  return `${row.created_at}_${row.id}`;
}

const BEFORE_MESSAGE = 'before must be the nextBefore of the previous page.';
const LIMIT_MESSAGE = `limit must be a whole number from 1 to ${SCHEDULE_LIST_MAX_LIMIT}.`;

const ScheduleCursorSchema = z
  .string()
  .transform((value) => {
    const split = value.lastIndexOf('_');
    return { createdAt: value.slice(0, split), id: value.slice(split + 1) };
  })
  .pipe(
    z.object({
      createdAt: z.iso.datetime({ offset: true, error: BEFORE_MESSAGE }),
      id: z.string().regex(PERSONA_UUID, BEFORE_MESSAGE),
    }),
  );

const ListSchedulesQuerySchema = z.object({
  limit: z.coerce.number(LIMIT_MESSAGE).int(LIMIT_MESSAGE).min(1, LIMIT_MESSAGE).max(SCHEDULE_LIST_MAX_LIMIT, LIMIT_MESSAGE),
  before: ScheduleCursorSchema.optional(),
  personaId: z.string().regex(PERSONA_UUID, 'personaId must be a UUID.').optional(),
});

export type ListSchedulesQuery = z.output<typeof ListSchedulesQuerySchema>;

export function parseListSchedulesQuery(params: URLSearchParams):
  | { ok: true; query: ListSchedulesQuery | null }
  | { ok: false; error: string } {
  if (!['limit', 'before', 'personaId'].some((name) => params.has(name))) return { ok: true, query: null };
  const parsed = ListSchedulesQuerySchema.safeParse(Object.fromEntries(params));
  if (!parsed.success) return { ok: false, error: [...new Set(parsed.error.issues.map((issue) => issue.message))].join(' ') };
  return { ok: true, query: parsed.data };
}

type MediaUrlsParseResult = { kind: 'media'; signed: boolean } | { kind: 'error'; message: string };

export function parseStatusMediaUrls(params: URLSearchParams): MediaUrlsParseResult {
  const mediaUrls = params.get('mediaUrls');
  if (mediaUrls === null || mediaUrls === 'true') return { kind: 'media', signed: true };
  if (mediaUrls === 'false') return { kind: 'media', signed: false };
  return { kind: 'error', message: 'mediaUrls must be true or false.' };
}

export const RANGE_MAX_SPAN_DAYS = 62;
export const RANGE_MAX_SLOTS = 1000;
export const MACHINE_RANGE_MAX_SPAN_DAYS = 30;
export const MACHINE_RANGE_MAX_SLOTS = 200;
export const RANGE_STATUSES = SLOT_STATUSES;

type RangeParseResult =
  | { kind: 'none' }
  | { kind: 'range'; from: string; to: string }
  | { kind: 'error'; message: string };

const ISO_INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

function parseInstant(value: string): Date | null {
  if (!ISO_INSTANT.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function parseStatusRange(params: URLSearchParams, maxSpanDays: number = RANGE_MAX_SPAN_DAYS): RangeParseResult {
  const from = params.get('from');
  const to = params.get('to');
  if (from === null && to === null) return { kind: 'none' };
  if (from === null || to === null) {
    return { kind: 'error', message: 'from and to must be provided together.' };
  }
  if (params.has('limit')) {
    return { kind: 'error', message: 'limit cannot be combined with from/to.' };
  }
  const fromDate = parseInstant(from);
  const toDate = parseInstant(to);
  if (fromDate === null || toDate === null) {
    return {
      kind: 'error',
      message: 'from and to must be ISO-8601 timestamps with a UTC offset.',
    };
  }
  if (fromDate.getTime() >= toDate.getTime()) {
    return { kind: 'error', message: 'from must be before to.' };
  }
  if (toDate.getTime() - fromDate.getTime() > maxSpanDays * 86_400_000) {
    return { kind: 'error', message: `The range cannot exceed ${maxSpanDays} days.` };
  }
  return { kind: 'range', from: fromDate.toISOString(), to: toDate.toISOString() };
}

export function hasExplicitOffset(value: string): boolean {
  return /(?:Z|[+-]\d{2}:?\d{2})$/.test(value.trim());
}

const StatusSlotSchema = z.object({
  id: z.string(),
  slot_at: z.string(),
  status: z.enum(SLOT_STATUSES),
  title: z.string().nullable(),
  description: z.string().nullable().optional(),
  error: z.string().nullable(),
  published_at: z.string().nullable(),
  schedule_id: z.string(),
  schedule: z
    .object({
      personaId: z.string().nullable(),
      providers: z.array(z.string()),
      accountIds: z.array(z.string()),
    })
    .nullable()
    .optional(),
  postUrl: z.string().nullable(),
  media: SlotMediaSchema.nullable().optional(),
  userNotices: z.array(PublishUserNoticeSchema).optional(),
  providerFailures: z.array(PublishProviderFailureSchema).optional(),
  nextRetryAt: z.string().optional(),
  retryNotice: z.string().optional(),
  publishLinks: z.array(PublishLinkSchema).optional(),
  nativeAccounts: z.array(NativeAccountSchema).optional(),
});

export const ListPostsResponseSchema = z.object({
  success: z.literal(true),
  upcoming: z.array(StatusSlotSchema),
  recent: z.array(StatusSlotSchema),
  hasAnyPost: z.boolean(),
});

export const ListPostsInRangeResponseSchema = z.object({
  success: z.literal(true),
  slots: z.array(StatusSlotSchema),
  truncated: z.boolean(),
});

export const GetSlotResponseSchema = SlotDetailSchema.extend({
  success: z.literal(true),
});

function nonBlank(message: string) {
  return z.string().min(1, message).refine((value) => value.trim().length > 0, message);
}

export const UpdateSlotBodySchema = z
  .object({
    title: nonBlank('title must be a non-empty string.')
      .max(PUBLISH_TITLE_MAX_LENGTH, `title must be at most ${PUBLISH_TITLE_MAX_LENGTH} characters.`)
      .optional(),
    description: nonBlank('description must be a non-empty string.')
      .max(PUBLISH_DESCRIPTION_MAX_LENGTH, `description must be at most ${PUBLISH_DESCRIPTION_MAX_LENGTH} characters.`)
      .optional(),
    slotAt: z
      .string()
      .refine((value) => hasExplicitOffset(value), {
        message: 'slotAt must carry an explicit timezone offset (Z or ±hh:mm).',
      })
      .optional(),
    firstComment: z
      .string()
      .max(FIRST_COMMENT_MAX_LENGTH, `firstComment must be at most ${FIRST_COMMENT_MAX_LENGTH} characters.`)
      .nullable()
      .optional(),
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.description !== undefined ||
      value.slotAt !== undefined ||
      value.firstComment !== undefined,
    { message: 'Provide title, description, slotAt or firstComment to update.' },
  );

export const UpdateSlotResponseSchema = z.object({
  success: z.literal(true),
  title: z.string().optional(),
  description: z.string().optional(),
  slotAt: z.string().optional(),
  firstComment: z.string().nullable().optional(),
});

export const DeleteSlotResponseSchema = z.object({
  success: z.literal(true),
});

export const RetrySlotResponseSchema = z.object({
  success: z.literal(true),
  status: z.literal('ready'),
});

const RetrySlotDispatchResponseSchema = z.object({
  success: z.literal(true),
  scheduled: z.literal(true),
});

const ReplaceSlotMediaBodySchema = z.object({
  uploadId: z.string().uuid('uploadId must be a UUID.'),
});

export const listSchedules = defineEndpoint({
  method: 'GET',
  path: '/api/schedule',
  query: ListSchedulesQuerySchema,
  response: ListSchedulesResponseSchema,
});

export const cancelSchedule = defineEndpoint({
  method: 'DELETE',
  path: '/api/schedule',
  response: CancelScheduleResponseSchema,
});

export const getCancelSchedulePreview = defineEndpoint({
  method: 'GET',
  path: '/api/schedule/cancel-preview',
  response: CancelSchedulePreviewResponseSchema,
});

export const listPosts = defineEndpoint({
  method: 'GET',
  path: '/api/schedule/status',
  response: ListPostsResponseSchema,
});

export const listPostsInRange = defineEndpoint({
  method: 'GET',
  path: '/api/schedule/status',
  response: ListPostsInRangeResponseSchema,
});

export const getSlot = defineEndpoint({
  method: 'GET',
  path: '/api/schedule/slots/:slotId',
  response: GetSlotResponseSchema,
});

export const updateSlotTitle = defineEndpoint({
  method: 'PATCH',
  path: '/api/schedule/slots/:slotId',
  body: UpdateSlotBodySchema,
  response: UpdateSlotResponseSchema,
});

export const deleteSlot = defineEndpoint({
  method: 'DELETE',
  path: '/api/schedule/slots/:slotId',
  response: DeleteSlotResponseSchema,
});

const ResyncNativeSlotBodySchema = z.object({
  provider: z.string().min(1, 'provider is required.'),
  accountId: z.string().min(1, 'accountId is required.'),
});

const ResyncNativeSlotResponseSchema = z.object({
  success: z.boolean(),
});

export const resyncNativeSlot = defineEndpoint({
  method: 'POST',
  path: '/api/schedule/slots/:slotId/native/resync',
  body: ResyncNativeSlotBodySchema,
  response: ResyncNativeSlotResponseSchema,
});

export const retrySlot = defineEndpoint({
  method: 'POST',
  path: '/api/schedule/slots/:slotId/retry',
  response: RetrySlotResponseSchema,
});

export const retrySlotDispatch = defineEndpoint({
  method: 'POST',
  path: '/api/schedule/slots/:slotId/dispatch',
  response: RetrySlotDispatchResponseSchema,
});

export const replaceSlotMedia = defineEndpoint({
  method: 'POST',
  path: '/api/schedule/slots/:slotId/replace-media',
  body: ReplaceSlotMediaBodySchema,
  response: RetrySlotResponseSchema,
});
