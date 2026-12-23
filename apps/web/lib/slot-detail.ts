import { isFirstCommentWarningCode } from '@/lib/contracts/first-comment';
import {
  isAnalyticsStatus,
  isMetricsWindow,
  LiveCountSchema,
  type LiveCountView,
  type MetricsRowView,
  type MetricsWindow,
} from '@/lib/contracts/metrics';
import type { FirstCommentOutcomeWarning } from '@/lib/first-comment/outcome-warnings';
import type { SlotDispatch } from '@/lib/post-detail-dispatch';
import { isSocialProvider } from '@/lib/providers/registry';
import { isPublishProvider, type PublishLink } from '@/lib/publish-links';
import { PostThumbnailTagsSchema, type PostThumbnailTags } from '@/lib/contracts/thumbnail-tags';

function narrowPublishLinks(value: unknown): PublishLink[] {
  if (!Array.isArray(value)) return [];
  const links: PublishLink[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const provider = record.provider;
    const url = record.url;
    if (!isPublishProvider(provider) || typeof url !== 'string') continue;
    if (!url.startsWith('https://')) continue;
    const accountId = typeof record.accountId === 'string' && record.accountId.length > 0 ? record.accountId : undefined;
    links.push({ provider, url, accountId });
  }
  return links;
}

export interface PostPromptFacts {
  slug: string;
  title: string;
  version: number | null;
  hash: string | null;
  source: 'official' | 'user';
}

export type SlotMediaKind = 'upload' | 'image' | 'text';

export function displayMediaKind(
  storageKind: SlotMediaKind | null,
  contentType: string | null,
): SlotMediaKind | null {
  if (contentType !== null && contentType.startsWith('image/')) return 'image';
  return storageKind;
}

export interface SlotMedia {
  kind: SlotMediaKind;
  url: string | null;
  contentType: string | null;
}

export function narrowSlotMedia(value: unknown): SlotMedia | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.kind !== 'upload' && record.kind !== 'image' && record.kind !== 'text') return null;
  if (record.kind === 'text') {
    return { kind: 'text', url: null, contentType: null };
  }
  return {
    kind: record.kind,
    url: typeof record.url === 'string' && record.url.length > 0 ? record.url : null,
    contentType: typeof record.contentType === 'string' ? record.contentType : null,
  };
}

export function narrowCommentWarnings(value: unknown): FirstCommentOutcomeWarning[] {
  if (!Array.isArray(value)) return [];
  const warnings: FirstCommentOutcomeWarning[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.provider !== 'string' || typeof record.accountId !== 'string') continue;
    if (!isFirstCommentWarningCode(record.code)) continue;
    warnings.push({ provider: record.provider, accountId: record.accountId, code: record.code });
  }
  return warnings;
}

export interface NarrowedSlotFields {
  publishLinks: PublishLink[];
  firstComment: string | null;
  commentWarnings: FirstCommentOutcomeWarning[];
  media: SlotMedia | null;
  customThumbnailUrl: string | null;
  thumbnailTags: PostThumbnailTags | null;
  dispatch?: SlotDispatch;
}

function narrowDispatch(value: unknown): SlotDispatch | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.scheduled !== 'boolean') return undefined;
  const nativeYouTubeAt = typeof record.nativeYouTubeAt === 'string' && record.nativeYouTubeAt !== '' ? record.nativeYouTubeAt : null;
  return { scheduled: record.scheduled, nativeYouTubeAt };
}

function narrowThumbnailTags(value: unknown): PostThumbnailTags | null {
  const parsed = PostThumbnailTagsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function narrowSlotFields(slot: object): NarrowedSlotFields {
  const record = slot as Record<string, unknown>;
  const dispatch = narrowDispatch(record.dispatch);
  return {
    publishLinks: narrowPublishLinks(record.publishLinks),
    firstComment: typeof record.firstComment === 'string' ? record.firstComment : null,
    commentWarnings: narrowCommentWarnings(record.commentWarnings),
    media: narrowSlotMedia(record.media),
    customThumbnailUrl:
      typeof record.customThumbnailUrl === 'string' && record.customThumbnailUrl.length > 0
        ? record.customThumbnailUrl
        : null,
    thumbnailTags: narrowThumbnailTags(record.thumbnailTags),
    ...(dispatch === undefined ? {} : { dispatch }),
  };
}

export interface PostScriptFacts {
  id: string;
  title: string;
  hook: string;
  status: string;
}

export function narrowPostScript(value: unknown): PostScriptFacts | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const { id, title, hook, status } = record;
  if (typeof id !== 'string' || typeof title !== 'string' || typeof hook !== 'string' || typeof status !== 'string') return null;
  return { id, title, hook, status };
}

export type PostMetricEntry = MetricsRowView & { collected: boolean };

export interface PostMetricsWindow {
  window: MetricsWindow;
  entries: PostMetricEntry[];
}

export interface PostDailyMetric {
  provider: PostMetricEntry['provider'];
  externalId: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  collectedAt: string;
  snapshotDate?: string;
}

export function narrowDailyMetrics(value: unknown): PostDailyMetric[] {
  if (!Array.isArray(value)) return [];
  const daily: PostDailyMetric[] = [];
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) continue;
    const entry = raw as Record<string, unknown>;
    if (!isSocialProvider(entry.provider)) continue;
    if (typeof entry.externalId !== 'string' || typeof entry.collectedAt !== 'string') continue;
    daily.push({
      provider: entry.provider,
      externalId: entry.externalId,
      views: narrowMetricNumber(entry.views),
      likes: narrowMetricNumber(entry.likes),
      comments: narrowMetricNumber(entry.comments),
      saves: narrowMetricNumber(entry.saves),
      collectedAt: entry.collectedAt,
      snapshotDate: typeof entry.snapshotDate === 'string' ? entry.snapshotDate : entry.collectedAt.slice(0, 10),
    });
  }
  return daily;
}

function narrowMetricNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function narrowMetricString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function narrowMetricEntry(value: unknown): PostMetricEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const entry = value as Record<string, unknown>;
  const { postId, accountId, externalId, publishedAt, collectedAt } = entry;
  if (!isSocialProvider(entry.provider)) return null;
  if (typeof postId !== 'string' || typeof accountId !== 'string' || typeof externalId !== 'string') return null;
  if (typeof publishedAt !== 'string' || typeof collectedAt !== 'string') return null;
  return {
    postId,
    personaId: narrowMetricString(entry.personaId),
    provider: entry.provider,
    accountId,
    externalId,
    publishedAt,
    views: narrowMetricNumber(entry.views),
    likes: narrowMetricNumber(entry.likes),
    comments: narrowMetricNumber(entry.comments),
    saves: narrowMetricNumber(entry.saves),
    analyticsViews: narrowMetricNumber(entry.analyticsViews),
    engagedViews: narrowMetricNumber(entry.engagedViews),
    stayedToWatchPct: narrowMetricNumber(entry.stayedToWatchPct),
    averageViewDurationSeconds: narrowMetricNumber(entry.averageViewDurationSeconds),
    averageViewPercentage: narrowMetricNumber(entry.averageViewPercentage),
    contentType: narrowMetricString(entry.contentType),
    analyticsStatus: isAnalyticsStatus(entry.analyticsStatus) ? entry.analyticsStatus : null,
    provisional: entry.provisional === true,
    collected: entry.collected === true,
    collectedAt,
    ageHours: narrowMetricNumber(entry.ageHours),
  };
}

export function narrowLiveCounts(value: unknown): LiveCountView[] {
  if (!Array.isArray(value)) return [];
  const live: LiveCountView[] = [];
  for (const raw of value) {
    const parsed = LiveCountSchema.safeParse(raw);
    if (parsed.success) live.push(parsed.data);
  }
  return live;
}

export function narrowPostMetrics(value: unknown): PostMetricsWindow[] {
  if (!Array.isArray(value)) return [];
  const windows: PostMetricsWindow[] = [];
  for (const rawWindow of value) {
    if (typeof rawWindow !== 'object' || rawWindow === null) continue;
    const windowRecord = rawWindow as Record<string, unknown>;
    if (!isMetricsWindow(windowRecord.window) || !Array.isArray(windowRecord.entries)) continue;
    const entries: PostMetricEntry[] = [];
    for (const rawEntry of windowRecord.entries) {
      const entry = narrowMetricEntry(rawEntry);
      if (entry !== null) entries.push(entry);
    }
    windows.push({ window: windowRecord.window, entries });
  }
  return windows;
}

export function narrowPostPrompt(value: unknown): PostPromptFacts | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const { slug, title, version, hash, source } = record;
  if (typeof slug !== 'string' || typeof title !== 'string') return null;
  if (version !== null && typeof version !== 'number') return null;
  if (hash !== null && typeof hash !== 'string') return null;
  if (source !== 'official' && source !== 'user') return null;
  return { slug, title, version, hash, source };
}
