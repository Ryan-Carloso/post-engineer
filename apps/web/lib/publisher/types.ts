import type { ScheduleMode } from '@/lib/contracts/schedule';
import { isScheduleMode } from '@/lib/contracts/schedule';
import { parseNativeState, type NativeState } from '@/lib/native/types';
import { parseLedgerClaim, type LedgerClaim } from '@/lib/upload/ledger-contract';
import { parseUploadState, type ResumableUploadState } from '@/lib/upload/resumable/hop';
import { parsePendingRemote, type PendingRemote } from '@/lib/upload/remote-work';
import { SCHEDULE_ACCOUNT_COLUMNS, SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/contracts/providers';
import { MAX_RETRY_AFTER_SECONDS } from '@/lib/publisher/constants';

export interface AccountOutcome {
  provider: string;
  accountId: string;
  video: string;
  status: string;
  attempts: number | null;
  code: string | null;
  requiresUser: boolean;
  notice: string | null;
  error: string | null;
  detail?: string | null;
  idempotencyKey?: string;
  retryAfterSeconds?: number;
  rcQuotaFirstFailedAt?: string;
  retryAt: string | null;
  inProgressWaitSeconds?: number;
  dayRetryUsed?: boolean;
  videoUrl?: string;
  permalink?: string;
  postId?: string;
  warnings?: string[];
  pendingRemote?: PendingRemote;
  uploadState?: ResumableUploadState;
  native?: NativeState;
  nextEventAt?: string;
  ledgerClaim?: LedgerClaim;
  pendingFirstComment?: string;
  firstCommentState?: 'pending' | 'posting' | 'posted' | 'failed';
}

export interface PublishSchedule {
  id: string | null;
  userId: string | null;
  personaId: string | null;
  providers: string[];
  accountIds: Record<SocialProvider, string[]>;
  pinterestBoardId: string | null;
  personaName: string | null;
  aiLabel: boolean;
}

export interface PublishSlot {
  id: string;
  userId: string | null;
  title: string | null;
  description: string | null;
  firstComment: string | null;
  mediaKind: string | null;
  mediaRef: string | null;
  mediaRefs: string[];
  slotAt?: string | null;
  mediaContentType: string | null;
  mediaClaimedAt: string | null;
  youtubeTags?: string[];
  youtubePrivacy?: string;
  scheduleMode?: ScheduleMode;
  thumbnailUploadId?: string;
  scriptId?: string;
  outcomes: AccountOutcome[];
  attempts: number;
  dispatchHops?: number;
  resumed: boolean;
  schedule: PublishSchedule;
}

export type MediaCleanup = { bucket: string; path: string } | null;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

export function attemptsOf(outcome: { attempts: number | null }): number {
  const value = outcome.attempts;
  return value === null ? 0 : Math.trunc(value);
}

function attachParkedWork(outcome: AccountOutcome, item: Record<string, unknown>): void {
  const pendingRemote = parsePendingRemote(item.pendingRemote);
  if (pendingRemote !== null) outcome.pendingRemote = pendingRemote;
  const uploadState = parseUploadState(item.uploadState);
  if (uploadState !== null) outcome.uploadState = uploadState;
}

function attachScheduleState(outcome: AccountOutcome, item: Record<string, unknown>): void {
  const native = parseNativeState(item.native);
  if (native !== null) outcome.native = native;
  const ledgerClaim = parseLedgerClaim(item.ledgerClaim);
  if (ledgerClaim !== null) outcome.ledgerClaim = ledgerClaim;
  if (item.dayRetryUsed === true) outcome.dayRetryUsed = true;
  const rcQuotaFirstFailedAt = item.rcQuotaFirstFailedAt;
  if (typeof rcQuotaFirstFailedAt === 'string' && !Number.isNaN(Date.parse(rcQuotaFirstFailedAt))) {
    outcome.rcQuotaFirstFailedAt = rcQuotaFirstFailedAt;
  }
  const nextEventAt = item.nextEventAt;
  if (typeof nextEventAt === 'string' && !Number.isNaN(Date.parse(nextEventAt))) outcome.nextEventAt = nextEventAt;
  if (typeof item.pendingFirstComment === 'string' && item.pendingFirstComment !== '') {
    outcome.pendingFirstComment = item.pendingFirstComment;
  }
  if (
    item.firstCommentState === 'pending' ||
    item.firstCommentState === 'posting' ||
    item.firstCommentState === 'posted' ||
    item.firstCommentState === 'failed'
  ) {
    outcome.firstCommentState = item.firstCommentState;
  }
}

function attachOutcomeExtras(outcome: AccountOutcome, item: Record<string, unknown>): void {
  if (typeof item.detail === 'string' && item.detail !== '') outcome.detail = item.detail;
  if (typeof item.retryAfterSeconds === 'number' && Number.isFinite(item.retryAfterSeconds) && item.retryAfterSeconds >= 0) {
    outcome.retryAfterSeconds = Math.min(item.retryAfterSeconds, MAX_RETRY_AFTER_SECONDS);
  }
  if (typeof item.inProgressWaitSeconds === 'number') outcome.inProgressWaitSeconds = item.inProgressWaitSeconds;
  if (typeof item.videoUrl === 'string') outcome.videoUrl = item.videoUrl;
  if (typeof item.permalink === 'string') outcome.permalink = item.permalink;
  if (typeof item.postId === 'string') outcome.postId = item.postId;
  if (typeof item.idempotencyKey === 'string' && item.idempotencyKey !== '') outcome.idempotencyKey = item.idempotencyKey;
  const warnings = stringList(item.warnings);
  if (warnings.length > 0) outcome.warnings = warnings;
  attachParkedWork(outcome, item);
  attachScheduleState(outcome, item);
}

function parseOutcome(item: Record<string, unknown>): AccountOutcome {
  const outcome: AccountOutcome = {
    provider: typeof item.provider === 'string' ? item.provider : '',
    accountId: typeof item.accountId === 'string' ? item.accountId : '',
    video: typeof item.video === 'string' ? item.video : '',
    status: typeof item.status === 'string' ? item.status : '',
    attempts: typeof item.attempts === 'number' && Number.isFinite(item.attempts) ? item.attempts : null,
    code: typeof item.code === 'string' ? item.code : null,
    requiresUser: item.requiresUser === true,
    notice: typeof item.notice === 'string' ? item.notice : null,
    error: typeof item.error === 'string' ? item.error : null,
    retryAt: typeof item.retryAt === 'string' ? item.retryAt : null,
  };
  attachOutcomeExtras(outcome, item);
  return outcome;
}

export function loadOutcomes(raw: unknown): AccountOutcome[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map(parseOutcome);
}

function parseSchedule(raw: unknown): PublishSchedule {
  const row = isRecord(raw) ? raw : {};
  const personas = isRecord(row.personas) ? row.personas : null;
  const accountIds = {} as Record<SocialProvider, string[]>;
  for (const provider of SOCIAL_PROVIDERS) {
    accountIds[provider] = stringList(row[SCHEDULE_ACCOUNT_COLUMNS[provider]]).filter((id) => id !== '');
  }
  return {
    id: optionalString(row.id),
    userId: optionalString(row.user_id),
    personaId: optionalString(row.persona_id),
    providers: stringList(row.providers),
    accountIds,
    pinterestBoardId: optionalString(row.pinterest_board_id),
    personaName: personas === null ? null : optionalString(personas.name),
    aiLabel: personas !== null && personas.ai_label === true,
  };
}

function youtubeChoiceOf(raw: Record<string, unknown>): Pick<PublishSlot, 'youtubeTags' | 'youtubePrivacy'> {
  const tags = stringList(raw.youtube_tags);
  const privacy = optionalString(raw.youtube_privacy);
  return {
    ...(tags.length > 0 ? { youtubeTags: tags } : {}),
    ...(privacy === null ? {} : { youtubePrivacy: privacy }),
  };
}

function scheduleModeChoiceOf(raw: Record<string, unknown>): Pick<PublishSlot, 'scheduleMode'> {
  return isScheduleMode(raw.schedule_mode) ? { scheduleMode: raw.schedule_mode } : {};
}

function thumbnailChoiceOf(raw: Record<string, unknown>): Pick<PublishSlot, 'thumbnailUploadId'> {
  const uploadId = optionalString(raw.thumbnail_upload_id);
  return uploadId === null ? {} : { thumbnailUploadId: uploadId };
}

function scriptChoiceOf(raw: Record<string, unknown>): Pick<PublishSlot, 'scriptId'> {
  const scriptId = optionalString(raw.script_id);
  return scriptId === null ? {} : { scriptId };
}

function mediaRefsOf(raw: Record<string, unknown>): string[] {
  const refs = stringList(raw.media_refs).filter((ref) => ref !== '');
  const primary = optionalString(raw.media_ref);
  if (refs.length > 0) return refs;
  return primary === null ? [] : [primary];
}

export function parseClaimedSlot(raw: unknown): PublishSlot {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id === '') {
    throw new Error('claim_next_publish_slot returned a row without an id');
  }
  const schedule = parseSchedule(raw.schedules);
  return {
    id: raw.id,
    userId: optionalString(raw.user_id) ?? schedule.userId,
    title: optionalString(raw.title),
    description: optionalString(raw.description),
    firstComment: optionalString(raw.first_comment),
    mediaKind: optionalString(raw.media_kind),
    mediaRef: optionalString(raw.media_ref),
    mediaRefs: mediaRefsOf(raw),
    mediaContentType: optionalString(raw.media_content_type),
    mediaClaimedAt: optionalString(raw.media_claimed_at),
    ...youtubeChoiceOf(raw),
    ...scheduleModeChoiceOf(raw),
    ...thumbnailChoiceOf(raw),
    ...scriptChoiceOf(raw),
    ...(optionalString(raw.slot_at) === null ? {} : { slotAt: optionalString(raw.slot_at) }),
    outcomes: loadOutcomes(raw.publish_outcomes),
    attempts: typeof raw.publish_attempts === 'number' ? raw.publish_attempts : 0,
    ...(typeof raw.dispatch_hops === 'number' ? { dispatchHops: raw.dispatch_hops } : {}),
    resumed: raw.resumed === true,
    schedule,
  };
}
