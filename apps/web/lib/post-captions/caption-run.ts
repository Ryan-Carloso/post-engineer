import { httpStatusOf } from '@/lib/account-break';
import { metricsTargets, type MetricsTarget } from '@/lib/metrics/post-metrics';
import { isYouTubeVideoId, type CaptionProbeResult } from '@/lib/youtube-captions';
import { scriptMatch, srtToText } from './caption-words';
import {
  CAPTION_PROBE_MAX_MS,
  CAPTIONS_PER_RUN,
  captionTextPurgeAfter,
  nextCaptionAttemptAt,
  type PostCaptionStatus,
} from './caption-schedule';

export interface CaptionScript {
  hook: string;
  body: string;
}

export interface DueCaption {
  postId: string;
  publishOutcomes: unknown[];
  attempts: number;
  script: CaptionScript | null;
}

export interface FetchedCaption {
  trackId: string;
  language: string;
  fetchedAt: Date;
  rawText: string;
  textPurgeAfter: Date;
  charCount: number;
  scriptSimilarity: number | null;
  scriptMismatch: boolean | null;
}

export interface CaptionRow {
  postId: string;
  videoId: string;
  status: PostCaptionStatus;
  attempts: number;
  nextAttemptAt: Date | null;
  fetched: FetchedCaption | null;
}

interface CaptionRunLogger {
  warn(message: string, metadata?: Record<string, unknown>): unknown;
}

export interface CaptionRunDeps {
  purge: (now: Date) => Promise<number>;
  listDue: (now: Date, limit: number) => Promise<DueCaption[]>;
  takeBudget: (now: Date) => Promise<boolean>;
  resolveTarget: (target: MetricsTarget) => Promise<MetricsTarget | null>;
  probe: (target: MetricsTarget) => Promise<CaptionProbeResult>;
  save: (row: CaptionRow) => Promise<void>;
  now: () => Date;
  deadline: Date;
  logger: CaptionRunLogger;
}

export interface CaptionRunReport {
  purged: number;
  saved: number;
  deferred: number;
  errors: number;
}

function youtubeTarget(outcomes: unknown[]): MetricsTarget | null {
  const target = metricsTargets(outcomes).targets.find((candidate) => candidate.provider === 'youtube');
  return target !== undefined && isYouTubeVideoId(target.externalId) ? target : null;
}

function fetchedCaption(result: Extract<CaptionProbeResult, { kind: 'ok' }>, script: CaptionScript | null, now: Date): FetchedCaption {
  const match = script === null ? null : scriptMatch(`${script.hook} ${script.body}`, srtToText(result.text));
  return {
    trackId: result.track.id,
    language: result.track.language,
    fetchedAt: now,
    rawText: result.text,
    textPurgeAfter: captionTextPurgeAfter(now),
    charCount: Array.from(result.text).length,
    scriptSimilarity: match === null ? null : match.similarity,
    scriptMismatch: match === null ? null : match.mismatch,
  };
}

async function probeStatus(
  deps: CaptionRunDeps,
  due: DueCaption,
  target: MetricsTarget,
): Promise<{ status: PostCaptionStatus; fetched: FetchedCaption | null }> {
  try {
    const resolved = await deps.resolveTarget(target);
    if (resolved === null) return { status: 'not_found', fetched: null };
    const result = await deps.probe(resolved);
    if (result.kind === 'ok') return { status: 'ok', fetched: fetchedCaption(result, due.script, deps.now()) };
    return { status: result.kind, fetched: null };
  } catch (error) {
    deps.logger.warn('[post-captions] caption probe failed; it is retried later', {
      postId: due.postId,
      status: httpStatusOf(error),
    });
    return { status: 'failed', fetched: null };
  }
}

async function purgeExpired(deps: CaptionRunDeps, report: CaptionRunReport): Promise<void> {
  try {
    report.purged = await deps.purge(deps.now());
  } catch (error) {
    report.errors += 1;
    deps.logger.warn('[post-captions] expired caption text not purged', {
      error: error instanceof Error ? error.message : 'unknown error',
    });
  }
}

async function budgetLeft(deps: CaptionRunDeps): Promise<boolean> {
  try {
    return await deps.takeBudget(deps.now());
  } catch (error) {
    deps.logger.warn('[post-captions] caption budget unreadable; captions wait for the next run', {
      error: error instanceof Error ? error.message : 'unknown error',
    });
    return false;
  }
}

export async function collectPostCaptions(deps: CaptionRunDeps): Promise<CaptionRunReport> {
  const report: CaptionRunReport = { purged: 0, saved: 0, deferred: 0, errors: 0 };
  await purgeExpired(deps, report);
  const due = await deps.listDue(deps.now(), CAPTIONS_PER_RUN);
  for (const [index, post] of due.entries()) {
    const target = youtubeTarget(post.publishOutcomes);
    if (target === null) {
      report.errors += 1;
      deps.logger.warn('[post-captions] post has no YouTube video id', { postId: post.postId });
      continue;
    }
    if (deps.now().getTime() + CAPTION_PROBE_MAX_MS > deps.deadline.getTime() || !(await budgetLeft(deps))) {
      report.deferred = due.length - index;
      break;
    }
    const { status, fetched } = await probeStatus(deps, post, target);
    const attempts = post.attempts + 1;
    try {
      await deps.save({
        postId: post.postId,
        videoId: target.externalId,
        status,
        attempts,
        nextAttemptAt: nextCaptionAttemptAt(status, attempts, deps.now()),
        fetched,
      });
      report.saved += 1;
    } catch (error) {
      report.errors += 1;
      deps.logger.warn('[post-captions] caption not saved', {
        postId: post.postId,
        status,
        error: error instanceof Error ? error.message : 'unknown error',
      });
    }
  }
  return report;
}
