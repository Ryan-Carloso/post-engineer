import type { SocialProvider } from '@/lib/providers/registry';
import type { LiveCountView } from './metrics-query';
import { metricsTargets, type MetricsCounters, type MetricsTarget } from './post-metrics';
import { classifySnapshotFailure, snapshotFailureDetails } from './snapshot-failure';

export const METRICS_REFRESH_MIN_AGE_MS = 60 * 60 * 1000;
const PERMANENT_FAILURE_REFRESH_DEFER_MS = 7 * 24 * 60 * 60 * 1000;
export const LIVE_MAX_POSTS = 50;
export const LIVE_BUDGET_MS = 45_000;
const LIVE_CONCURRENCY = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface LivePost {
  id: string;
  personaId: string | null;
  publishedAt: string;
  outcomes: unknown[];
  title?: string | null;
}

export interface LiveTarget extends MetricsTarget {
  postId: string;
  personaId: string | null;
  publishedAt: string;
  title?: string | null;
}

export interface LiveReading {
  postId: string;
  provider: SocialProvider;
  accountId: string;
  externalId: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  fetchedAt: string | null;
}

export interface LiveFilter {
  provider: SocialProvider | null;
  accountId: string | null;
}

export interface LiveLogger {
  warn(message: string, metadata?: Record<string, unknown>): unknown;
  info(message: string, metadata?: Record<string, unknown>): unknown;
}

export interface LiveCountsDeps {
  claim: (userId: string, targets: LiveTarget[], now: Date) => Promise<Set<string>>;
  readLatest: (userId: string, postIds: string[]) => Promise<LiveReading[]>;
  fetchCounters: (userId: string, target: MetricsTarget) => Promise<MetricsCounters>;
  resolveTarget: (userId: string, target: MetricsTarget) => Promise<MetricsTarget | null>;
  save: (userId: string, target: LiveTarget, counters: MetricsCounters, fetchedAt: Date) => Promise<void>;
  deferRefresh: (userId: string, target: LiveTarget, until: Date) => Promise<void>;
  now: () => Date;
  logger: LiveLogger;
}

export type LiveRefresh = 'inline' | 'background';

export interface LiveRefreshOptions {
  refresh?: LiveRefresh;
  schedule?: (task: () => Promise<void>) => void;
  maxPosts?: number;
}

export async function dispatchRefresh(refresh: () => Promise<void>, options: LiveRefreshOptions): Promise<void> {
  if (options.refresh !== 'background') {
    await refresh();
    return;
  }
  const schedule = options.schedule ?? ((task: () => Promise<void>): void => void task());
  schedule(refresh);
}

const NO_FILTER: LiveFilter = { provider: null, accountId: null };

export function liveKey(target: { postId: string; provider: string; externalId: string }): string {
  return `${target.postId}:${target.provider}:${target.externalId}`;
}

export function liveTargets(posts: readonly LivePost[], filter: LiveFilter = NO_FILTER): LiveTarget[] {
  const targets: LiveTarget[] = [];
  const seen = new Set<string>();
  for (const post of posts) {
    for (const target of metricsTargets(post.outcomes).targets) {
      if (filter.provider !== null && target.provider !== filter.provider) continue;
      if (filter.accountId !== null && target.accountId !== filter.accountId) continue;
      const live = { ...target, postId: post.id, personaId: post.personaId, publishedAt: post.publishedAt, title: post.title ?? null };
      if (seen.has(liveKey(live))) continue;
      seen.add(liveKey(live));
      targets.push(live);
    }
  }
  return targets;
}

export function viewsPerDay(views: number | null, publishedAt: string, fetchedAt: string | null): number | null {
  if (views === null || fetchedAt === null) return null;
  const published = Date.parse(publishedAt);
  const fetched = Date.parse(fetchedAt);
  if (Number.isNaN(published) || Number.isNaN(fetched)) return null;
  const days = Math.max(1, (fetched - published) / DAY_MS);
  return Math.round((views / days) * 10) / 10;
}

function remainingMs(startedAt: Date, now: Date, budgetMs: number): number {
  return budgetMs - (now.getTime() - startedAt.getTime());
}

export async function runWithinBudget<T>(
  items: readonly T[],
  work: (item: T) => Promise<void>,
  options: { now: () => Date; startedAt: Date; budgetMs: number; concurrency?: number },
): Promise<number> {
  const size = options.concurrency ?? LIVE_CONCURRENCY;
  let started = 0;
  for (let index = 0; index < items.length; index += size) {
    const left = remainingMs(options.startedAt, options.now(), options.budgetMs);
    if (left <= 0) break;
    const chunk = items.slice(index, index + size);
    started += chunk.length;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<'deadline'>((resolve) => {
      timer = setTimeout(() => resolve('deadline'), left);
    });
    const outcome = await Promise.race([Promise.all(chunk.map(work)).then(() => 'done' as const), deadline]);
    clearTimeout(timer);
    if (outcome === 'deadline') break;
  }
  return started;
}

function failureIdentity(
  target: LiveTarget,
  resolved: MetricsTarget | null,
  details: ReturnType<typeof snapshotFailureDetails>,
) {
  return {
    postId: target.postId,
    provider: target.provider,
    account_id: resolved === null ? target.accountId : resolved.accountId,
    externalId: resolved === null ? target.externalId : resolved.externalId,
    status: details.status,
    metaCode: details.metaCode,
    metaSubcode: details.metaSubcode,
  };
}

function permanentFailureMessage(kind: Exclude<ReturnType<typeof classifySnapshotFailure>, 'transient'>): string {
  switch (kind) {
    case 'account_gone':
      return '[metrics-live] live count skipped: account no longer exists';
    case 'token_dead':
      return '[metrics-live] live count skipped: credential rejected by the provider';
    case 'media_gone':
      return '[metrics-live] live count skipped: post no longer exists on the provider';
    case 'insights_unavailable':
      return '[metrics-live] live count skipped: insights not available for this post/account';
  }
}

async function reportRefreshFailure(
  deps: LiveCountsDeps,
  userId: string,
  target: LiveTarget,
  resolved: MetricsTarget | null,
  error: unknown,
): Promise<void> {
  const identity = failureIdentity(target, resolved, snapshotFailureDetails(error));
  const kind = classifySnapshotFailure(error);
  if (kind === 'transient') {
    deps.logger.warn('[metrics-live] live count not read', {
      ...identity,
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }
  deps.logger.info(permanentFailureMessage(kind), identity);
  try {
    await deps.deferRefresh(
      userId,
      { ...target, accountId: identity.account_id, externalId: identity.externalId },
      new Date(deps.now().getTime() + PERMANENT_FAILURE_REFRESH_DEFER_MS),
    );
  } catch (deferError) {
    deps.logger.warn('[metrics-live] permanent-failure backoff write failed', {
      ...identity,
      error: deferError instanceof Error ? deferError.message : String(deferError),
    });
  }
}

async function refreshOne(deps: LiveCountsDeps, userId: string, target: LiveTarget): Promise<void> {
  let resolved: MetricsTarget | null = null;
  try {
    resolved = await deps.resolveTarget(userId, target);
    if (resolved === null) return;
    const counters = await deps.fetchCounters(userId, resolved);
    await deps.save(userId, { ...target, accountId: resolved.accountId }, counters, deps.now());
  } catch (error) {
    await reportRefreshFailure(deps, userId, target, resolved, error);
  }
}

function toView(target: LiveTarget, reading: LiveReading | undefined): LiveCountView {
  const fetchedAt = reading?.fetchedAt ?? null;
  const views = reading?.views ?? null;
  return {
    postId: target.postId,
    personaId: target.personaId,
    provider: target.provider,
    accountId: reading?.accountId ?? target.accountId,
    externalId: target.externalId,
    publishedAt: target.publishedAt,
    views,
    likes: reading?.likes ?? null,
    comments: reading?.comments ?? null,
    saves: reading?.saves ?? null,
    fetchedAt,
    viewsPerDay: viewsPerDay(views, target.publishedAt, fetchedAt),
  };
}

export async function readLiveCounts(
  deps: LiveCountsDeps,
  userId: string,
  posts: readonly LivePost[],
  filter: LiveFilter = NO_FILTER,
  options: LiveRefreshOptions = {},
): Promise<LiveCountView[]> {
  const targets = liveTargets(posts.slice(0, options.maxPosts ?? LIVE_MAX_POSTS), filter);
  if (targets.length === 0) return [];
  const startedAt = deps.now();
  const claimed = await deps.claim(userId, targets, startedAt);
  const stale = targets.filter((target) => claimed.has(liveKey(target)));
  await dispatchRefresh(async () => {
    await runWithinBudget(stale, (target) => refreshOne(deps, userId, target), {
      now: deps.now,
      startedAt,
      budgetMs: LIVE_BUDGET_MS,
    });
  }, options);
  const readings = await deps.readLatest(userId, [...new Set(targets.map((target) => target.postId))]);
  const byKey = new Map(readings.map((reading) => [liveKey(reading), reading]));
  return targets.map((target) => toView(target, byKey.get(liveKey(target))));
}
