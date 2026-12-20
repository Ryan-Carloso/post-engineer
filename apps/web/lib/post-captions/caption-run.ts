import { httpStatusOf } from '@/lib/account-break';
import type { MetricsTarget } from '@/lib/metrics/post-metrics';
import type { CaptionProbeResult } from '@/lib/youtube-captions';
import { captionTarget } from './caption-target';
import { scriptMatch, srtToText } from './caption-words';
import {
  CAPTION_PROBE_MAX_MS,
  CAPTIONS_PER_RUN,
  POST_CAPTION_NO_VIDEO_STATUSES,
  captionTextPurgeAfter,
  nextCaptionAttemptAt,
  type PostCaptionStatus,
} from './caption-schedule';

interface CaptionScript {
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
  videoId: string | null;
  status: PostCaptionStatus;
  attempts: number;
  nextAttemptAt: Date | null;
  fetched: FetchedCaption | null;
}

interface CaptionRunLogger {
  warn(message: string, metadata?: Record<string, unknown>): unknown;
}

export class CaptionRowRejected extends Error {}

export interface CaptionRunDeps {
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
  saved: number;
  deferred: number;
  errors: number;
}

function fetchedCaption(result: Extract<CaptionProbeResult, { kind: 'ok' }>, script: CaptionScript | null, now: Date): FetchedCaption {
  const rawText = result.text.split('\u0000').join('');
  const match = script === null ? null : scriptMatch(`${script.hook} ${script.body}`, srtToText(rawText));
  return {
    trackId: result.track.id,
    language: result.track.language,
    fetchedAt: now,
    rawText,
    textPurgeAfter: captionTextPurgeAfter(now),
    charCount: Array.from(rawText).length,
    scriptSimilarity: match === null ? null : match.similarity,
    scriptMismatch: match === null ? null : match.mismatch,
  };
}

type ProbeOutcome = { status: PostCaptionStatus; fetched: FetchedCaption | null };

function probeFailed(deps: CaptionRunDeps, due: DueCaption, error: unknown): ProbeOutcome {
  deps.logger.warn('[post-captions] caption probe failed; it is retried later', {
    postId: due.postId,
    status: httpStatusOf(error),
  });
  return { status: 'failed', fetched: null };
}

async function resolveTarget(deps: CaptionRunDeps, due: DueCaption, target: MetricsTarget): Promise<MetricsTarget | ProbeOutcome> {
  try {
    const resolved = await deps.resolveTarget(target);
    return resolved === null ? { status: 'not_found', fetched: null } : resolved;
  } catch (error) {
    return probeFailed(deps, due, error);
  }
}

async function probeTarget(deps: CaptionRunDeps, due: DueCaption, target: MetricsTarget): Promise<ProbeOutcome> {
  try {
    const result = await deps.probe(target);
    if (result.kind === 'ok') return { status: 'ok', fetched: fetchedCaption(result, due.script, deps.now()) };
    return { status: result.kind, fetched: null };
  } catch (error) {
    return probeFailed(deps, due, error);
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

function captionRow(due: DueCaption, videoId: string | null, outcome: ProbeOutcome, now: Date): CaptionRow {
  const attempts = due.attempts + 1;
  return {
    postId: due.postId,
    videoId,
    status: outcome.status,
    attempts,
    nextAttemptAt: nextCaptionAttemptAt(outcome.status, attempts, now),
    fetched: outcome.fetched,
  };
}

function terminalFailureFallback(row: CaptionRow): CaptionRow | null {
  if (row.status === 'failed' && row.nextAttemptAt === null && row.fetched === null) return null;
  return { ...row, status: 'failed', nextAttemptAt: null, fetched: null };
}

async function saveRow(deps: CaptionRunDeps, report: CaptionRunReport, row: CaptionRow): Promise<void> {
  try {
    await deps.save(row);
    report.saved += 1;
  } catch (error) {
    report.errors += 1;
    deps.logger.warn('[post-captions] caption not saved', {
      postId: row.postId,
      status: row.status,
      error: error instanceof Error ? error.message : 'unknown error',
    });
    const fallback = error instanceof CaptionRowRejected ? terminalFailureFallback(row) : null;
    if (fallback !== null) await saveRow(deps, report, fallback);
  }
}

type PostStep = 'done' | 'deferred';

async function collectOne(deps: CaptionRunDeps, report: CaptionRunReport, post: DueCaption): Promise<PostStep> {
  const target = captionTarget(post.publishOutcomes);
  if (target === null) {
    deps.logger.warn('[post-captions] post has no YouTube video id; it is not tried again', { postId: post.postId });
    await saveRow(deps, report, captionRow(post, null, { status: POST_CAPTION_NO_VIDEO_STATUSES[0], fetched: null }, deps.now()));
    return 'done';
  }
  if (deps.now().getTime() + CAPTION_PROBE_MAX_MS > deps.deadline.getTime()) return 'deferred';
  const resolved = await resolveTarget(deps, post, target);
  if ('status' in resolved) {
    await saveRow(deps, report, captionRow(post, target.externalId, resolved, deps.now()));
    return 'done';
  }
  if (!(await budgetLeft(deps))) return 'deferred';
  const outcome = await probeTarget(deps, post, resolved);
  await saveRow(deps, report, captionRow(post, target.externalId, outcome, deps.now()));
  return 'done';
}

export async function collectPostCaptions(deps: CaptionRunDeps): Promise<CaptionRunReport> {
  const report: CaptionRunReport = { saved: 0, deferred: 0, errors: 0 };
  const due = await deps.listDue(deps.now(), CAPTIONS_PER_RUN);
  for (const [index, post] of due.entries()) {
    if ((await collectOne(deps, report, post)) === 'deferred') {
      report.deferred = due.length - index;
      break;
    }
  }
  return report;
}
