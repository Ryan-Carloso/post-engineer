import { CAPTION_PROBE_QUOTA_UNITS, CAPTION_TEXT_MAX_STORAGE_DAYS } from '@/lib/youtube-captions';

export const POST_CAPTION_STATUSES = [
  'ok',
  'not_ready',
  'forbidden',
  'quota_exceeded',
  'scope_missing',
  'not_found',
  'failed',
] as const;
export type PostCaptionStatus = (typeof POST_CAPTION_STATUSES)[number];

export const POST_CAPTION_NO_VIDEO_STATUSES = ['not_found'] as const satisfies readonly PostCaptionStatus[];

export const POST_CAPTION_RETRY_STATUSES = ['not_ready', 'quota_exceeded', 'failed'] as const satisfies readonly PostCaptionStatus[];

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export const CAPTION_DUE_AFTER_HOURS = 72;
export const CAPTION_LOOKBACK_HOURS = 672;
export const CAPTION_MAX_ATTEMPTS = 5;
const CAPTION_RETRY_BASE_HOURS = 24;
const CAPTION_PURGE_SLACK_DAYS = 2;
const CAPTION_TEXT_KEEP_DAYS = CAPTION_TEXT_MAX_STORAGE_DAYS - CAPTION_PURGE_SLACK_DAYS;
const CAPTION_DAILY_QUOTA_UNITS = 5_000;
export const CAPTION_DAILY_BUDGET = Math.floor(CAPTION_DAILY_QUOTA_UNITS / CAPTION_PROBE_QUOTA_UNITS);
export const CAPTION_BUDGET_WINDOW_MS = 2 * DAY_MS;
export const CAPTIONS_PER_RUN = 5;
export const CAPTION_PROBE_MAX_MS = 50_000;

function isRetryStatus(status: PostCaptionStatus): boolean {
  return POST_CAPTION_RETRY_STATUSES.some((retry) => retry === status);
}

export function nextCaptionAttemptAt(status: PostCaptionStatus, attempts: number, now: Date): Date | null {
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > CAPTION_MAX_ATTEMPTS) {
    throw new Error(`caption attempts must be 1 to ${CAPTION_MAX_ATTEMPTS}, got ${attempts}`);
  }
  if (!isRetryStatus(status) || attempts === CAPTION_MAX_ATTEMPTS) return null;
  return new Date(now.getTime() + CAPTION_RETRY_BASE_HOURS * 2 ** (attempts - 1) * HOUR_MS);
}

export function captionTextPurgeAfter(fetchedAt: Date): Date {
  return new Date(fetchedAt.getTime() + CAPTION_TEXT_KEEP_DAYS * DAY_MS);
}

const QUOTA_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function captionBudgetKey(now: Date): string {
  return `youtube-captions:${QUOTA_DAY.format(now)}`;
}

export async function takeCaptionBudget(
  counter: (key: string, windowMs: number) => Promise<{ count: number }>,
  now: Date,
): Promise<boolean> {
  const { count } = await counter(captionBudgetKey(now), CAPTION_BUDGET_WINDOW_MS);
  return count <= CAPTION_DAILY_BUDGET;
}
