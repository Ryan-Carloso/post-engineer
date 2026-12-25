import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';
import { FirstCommentWarningSchema } from './first-comment.js';
import { LiveCountSchema, MetricsRowSchema, METRICS_WINDOWS } from './metrics.js';
import { NATIVE_PROVIDERS, SOCIAL_PROVIDERS } from './providers.js';
import { PostThumbnailTagsSchema } from './thumbnail-tags.js';

const NATIVE_STATUSES = ['scheduled', 'out_of_sync', 'confirmed', 'cancelled', 'unknown'] as const;

export const NativeAccountSchema = z.object({
  provider: z.enum(NATIVE_PROVIDERS),
  accountId: z.string(),
  accountLabel: z.string(),
  status: z.enum(NATIVE_STATUSES),
  publishAt: z.string(),
  remoteUrl: z.string().nullable(),
  outOfSyncReason: z.string().nullable(),
  canResync: z.boolean(),
});

export const PublishLinkSchema = z.object({
  provider: z.enum(SOCIAL_PROVIDERS),
  url: z.string(),
  accountId: z.string().optional(),
});

export const PublishUserNoticeSchema = z.object({
  provider: z.string(),
  accountId: z.string(),
  code: z.string(),
  requiresUser: z.literal(true),
  notice: z.string(),
});

export const PublishProviderFailureSchema = z.object({
  provider: z.string(),
  accountId: z.string(),
  code: z.string(),
  status: z.enum(['failed', 'retrying', 'published']),
  requiresUser: z.boolean(),
  notice: z.string(),
  detail: z.string().optional(),
  nextRetryAt: z.string().optional(),
});

export const SlotMediaSchema = z.object({
  kind: z.enum(['upload', 'image', 'text']),
  url: z.string().nullable(),
  contentType: z.string().nullable(),
  uploadId: z.string().nullable().optional(),
});

const SlotDispatchSchema = z.object({
  scheduled: z.boolean(),
  nativeYouTubeAt: z.string().nullable().optional(),
});

const SlotPostSchema = z.object({
  id: z.string(),
  scheduleId: z.string(),
  slotAt: z.string(),
  status: z.string(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  error: z.string().nullable(),
  publishedAt: z.string().nullable(),
  publishLinks: z.array(PublishLinkSchema),
  userNotices: z.array(PublishUserNoticeSchema),
  providerFailures: z.array(PublishProviderFailureSchema),
  firstComment: z.string().nullable(),
  commentWarnings: z.array(FirstCommentWarningSchema),
  postUrl: z.string().nullable(),
  media: SlotMediaSchema.nullable().optional(),
  customThumbnailUrl: z.string().nullable().optional(),
  thumbnailTags: PostThumbnailTagsSchema.nullable().optional(),
  retry: z.enum(['available', 'media_expired']).nullable(),
  nextRetryAt: z.string().nullable().optional(),
  retryNotice: z.string().nullable().optional(),
  dispatch: SlotDispatchSchema.optional(),
});

const SlotScheduleSchema = z.object({
  id: z.string(),
  personaId: z.string().nullable(),
  providers: z.array(z.string()),
  youtubeAccountIds: z.array(z.string()),
  instagramAccountIds: z.array(z.string()),
  linkedinAccountIds: z.array(z.string()),
  blueskyAccountIds: z.array(z.string()),
  threadsAccountIds: z.array(z.string()),
  facebookAccountIds: z.array(z.string()),
  pinterestAccountIds: z.array(z.string()),
  pinterestBoardId: z.string().nullable(),
  threespeakAccountIds: z.array(z.string()),
  rumbleAccountIds: z.array(z.string()),
  fanvueAccountIds: z.array(z.string()),
  telegramAccountIds: z.array(z.string()),
  tumblrAccountIds: z.array(z.string()),
  ghostAccountIds: z.array(z.string()),
  wordpressAccountIds: z.array(z.string()),
  bloggerAccountIds: z.array(z.string()),
  mastodonAccountIds: z.array(z.string()),
  devtoAccountIds: z.array(z.string()),
  hashnodeAccountIds: z.array(z.string()),
  timezone: z.string(),
  publishMode: z.enum(['scheduled', 'asap']),
});

const PostScriptSchema = z.object({
  id: z.string(),
  title: z.string(),
  hook: z.string(),
  status: z.string(),
});

const PostPromptFactsSchema = z.object({
  slug: z.string(),
  title: z.string(),
  version: z.number().nullable(),
  hash: z.string().nullable(),
  source: z.enum(['official', 'user']),
});

const PostMetricEntrySchema = MetricsRowSchema.extend({
  collected: z.boolean(),
});

const PostMetricsWindowSchema = z.object({
  window: z.enum(METRICS_WINDOWS),
  entries: z.array(PostMetricEntrySchema),
});

const PostMetricsSchema = z.array(PostMetricsWindowSchema);

const PostDailyMetricSchema = z.object({
  provider: z.enum(SOCIAL_PROVIDERS),
  externalId: z.string(),
  views: z.number().nullable(),
  likes: z.number().nullable(),
  comments: z.number().nullable(),
  saves: z.number().nullable(),
  collectedAt: z.string(),
  snapshotDate: z.string().optional(),
});

const PostDailyMetricsSchema = z.array(PostDailyMetricSchema);

export const SlotDetailSchema = z.object({
  slot: SlotPostSchema,
  schedule: SlotScheduleSchema,
  persona: z.object({ id: z.string(), name: z.string() }).nullable(),
  prompt: PostPromptFactsSchema.nullable(),
  script: PostScriptSchema.nullable(),
  metrics: PostMetricsSchema,
  dailyMetrics: PostDailyMetricsSchema.optional(),
  live: z.array(LiveCountSchema).optional(),
  nativeAccounts: z.array(NativeAccountSchema).optional(),
});

export const GetPostResponseSchema = z.object({
  success: z.literal(true),
  slot: SlotPostSchema,
  schedule: SlotScheduleSchema,
  persona: z.object({ id: z.string(), name: z.string() }).nullable(),
  prompt: PostPromptFactsSchema.nullable(),
  script: PostScriptSchema.nullable(),
  metrics: PostMetricsSchema,
  dailyMetrics: PostDailyMetricsSchema.optional(),
  live: z.array(LiveCountSchema).optional(),
  nativeAccounts: z.array(NativeAccountSchema).optional(),
});

export const getPost = defineEndpoint({
  method: 'GET',
  path: '/api/posts/:id',
  response: GetPostResponseSchema,
});
