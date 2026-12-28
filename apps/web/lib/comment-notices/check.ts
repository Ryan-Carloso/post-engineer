import { runWithinBudget, type LiveLogger, type LiveTarget } from '@/lib/metrics/live-counts';
import type { FoundComment } from './networks';

export const COMMENT_CHECK_MIN_AGE_MS = 60 * 60 * 1000;
export const COMMENT_CHECK_MAX_POSTS = 20;
const COMMENT_CHECK_BUDGET_MS = 20_000;
const FIRST_CHECK_LOOKBACK_MS = 24 * 60 * 60 * 1000;

export interface CommentWatch {
  id: string;
  provider: string;
  externalId: string;
  seenAt: string;
  newCount: number;
}

export interface CommentCheckDeps {
  claim: (userId: string, now: Date) => Promise<{ previous: string | null } | null>;
  listTargets: (userId: string) => Promise<LiveTarget[]>;
  watch: (userId: string, targets: LiveTarget[], since: string) => Promise<CommentWatch[]>;
  readYouTube: (userId: string, channelId: string) => Promise<FoundComment[]>;
  readBluesky: (uri: string) => Promise<FoundComment[]>;
  readInstagram: (userId: string, accountId: string, mediaId: string) => Promise<FoundComment[]>;
  save: (userId: string, watch: CommentWatch, fresh: { count: number; latestAt: string | null }) => Promise<void>;
  now: () => Date;
  logger: Pick<LiveLogger, 'warn'>;
}

interface NetworkRead {
  provider: string;
  accountId: string;
  externalIds: string[];
  read: () => Promise<FoundComment[]>;
}

export function countFresh(comments: readonly FoundComment[], externalId: string, seenAt: string): { count: number; latestAt: string | null } {
  const seen = Date.parse(seenAt);
  const fresh = comments
    .filter((comment) => comment.externalId === externalId && Date.parse(comment.at) > seen)
    .map((comment) => comment.at)
    .sort((left, right) => Date.parse(right) - Date.parse(left));
  return { count: fresh.length, latestAt: fresh.length === 0 ? null : fresh[0] };
}

function planReads(deps: CommentCheckDeps, userId: string, targets: readonly LiveTarget[]): NetworkRead[] {
  const channels = new Map<string, string[]>();
  for (const target of targets) {
    if (target.provider !== 'youtube') continue;
    const videos = channels.get(target.accountId);
    if (videos === undefined) channels.set(target.accountId, [target.externalId]);
    else videos.push(target.externalId);
  }
  const reads: NetworkRead[] = [...channels].map(([accountId, externalIds]) => ({
    provider: 'youtube', accountId, externalIds, read: () => deps.readYouTube(userId, accountId),
  }));
  for (const { provider, accountId, externalId } of targets) {
    if (provider === 'bluesky') {
      reads.push({ provider, accountId, externalIds: [externalId], read: () => deps.readBluesky(externalId) });
    }
    if (provider === 'instagram') {
      reads.push({ provider, accountId, externalIds: [externalId], read: () => deps.readInstagram(userId, accountId, externalId) });
    }
  }
  return reads;
}

async function runRead(deps: CommentCheckDeps, userId: string, job: NetworkRead, watches: readonly CommentWatch[]): Promise<void> {
  try {
    const comments = await job.read();
    for (const watch of watches) {
      if (watch.provider !== job.provider || !job.externalIds.includes(watch.externalId)) continue;
      const fresh = countFresh(comments, watch.externalId, watch.seenAt);
      if (fresh.count !== watch.newCount) await deps.save(userId, watch, fresh);
    }
  } catch (error) {
    deps.logger.warn('[comment-notices] comments not read', {
      user_id: userId,
      provider: job.provider,
      account_id: job.accountId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function checkComments(deps: CommentCheckDeps, userId: string): Promise<void> {
  const startedAt = deps.now();
  const claim = await deps.claim(userId, startedAt);
  if (claim === null) return;
  const targets = await deps.listTargets(userId);
  if (targets.length === 0) return;
  const since = claim.previous ?? new Date(startedAt.getTime() - FIRST_CHECK_LOOKBACK_MS).toISOString();
  const watches = await deps.watch(userId, targets, since);
  await runWithinBudget(planReads(deps, userId, targets), (job) => runRead(deps, userId, job, watches), {
    now: deps.now,
    startedAt,
    budgetMs: COMMENT_CHECK_BUDGET_MS,
  });
}
