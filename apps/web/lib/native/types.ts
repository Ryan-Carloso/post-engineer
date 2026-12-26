import { NATIVE_PROVIDERS, isNativeProvider, type NativeProvider } from '@/lib/contracts/providers';

export const NATIVE_NETWORKS: readonly NativeProvider[] = NATIVE_PROVIDERS;
export type NativeNetwork = NativeProvider;

const NATIVE_STATUSES = ['scheduled', 'out_of_sync', 'confirmed', 'cancelled', 'unknown'] as const;
export type NativeScheduleStatus = (typeof NATIVE_STATUSES)[number];

const NATIVE_FAILURE_CODES = ['unsupported', 'not_found', 'unauthorized', 'window', 'rejected', 'transient'] as const;
export type NativeFailureCode = (typeof NATIVE_FAILURE_CODES)[number];
export type NativeResult<T> = { ok: true; value: T } | { ok: false; code: NativeFailureCode; message: string };
export type NativeStatus = 'scheduled' | 'published' | 'pending' | 'missing';

const REMOTE_DELETE_SUPPORT: Record<NativeNetwork, boolean> = {
  youtube: true,
  facebook: true,
  fanvue: true,
};

export function canDeleteRemote(network: NativeNetwork): boolean {
  return REMOTE_DELETE_SUPPORT[network];
}

export function isResyncable(native: Pick<NativeState, 'network' | 'resyncable'>): boolean {
  return native.resyncable ?? canDeleteRemote(native.network);
}

const YOUTUBE_PRIVACY_VALUES = ['public', 'private', 'unlisted'] as const;
type YoutubePrivacy = (typeof YOUTUBE_PRIVACY_VALUES)[number];

function isYoutubePrivacy(value: unknown): value is YoutubePrivacy {
  return typeof value === 'string' && (YOUTUBE_PRIVACY_VALUES as readonly string[]).includes(value);
}

export interface NativeState {
  network: NativeNetwork;
  remoteId: string;
  publishAt: string;
  syncedVersion: number;
  status: NativeScheduleStatus;
  remoteUrl?: string;
  checks?: number;
  confirmFailureCode?: NativeFailureCode;
  outOfSyncReason?: string;
  resyncable?: boolean;
  privacy?: YoutubePrivacy;
}

export const NATIVE_MAX_CONFIRM_CHECKS = 3;
export const NATIVE_CONFIRM_BACKOFF_SECONDS = [300, 900] as const;

const ACCESS_CHECK_MINUTES = 15;
const FREEZE_MINUTES = 2;
const CONFIRM_MINUTES = 5;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const FACEBOOK_MIN_LEAD_MS = 10 * MINUTE_MS;
const FACEBOOK_VIDEO_MAX_MONTHS = 6;
const FACEBOOK_FEED_MAX_DAYS = 30;
export const FANVUE_SCHEDULE_MAX_LEAD_MS = 365 * DAY_MS;

export type NativeWindow = 'native' | 'alarm';
export type FacebookNativeKind = 'video' | 'feed' | 'photo';

export interface NativeEventTimes {
  uploadAt: Date;
  accessCheckAt: Date;
  freezeAt: Date;
  confirmAt: Date;
}

export function isNativeNetwork(value: unknown): value is NativeNetwork {
  return isNativeProvider(value);
}

export function isNativeStatus(value: unknown): value is NativeScheduleStatus {
  return typeof value === 'string' && (NATIVE_STATUSES as readonly string[]).includes(value);
}

function isNativeFailureCode(value: unknown): value is NativeFailureCode {
  return typeof value === 'string' && (NATIVE_FAILURE_CODES as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && value.includes('T') && !Number.isNaN(Date.parse(value));
}

function isHttpsUrl(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('https://');
}

export function parseNativeState(raw: unknown): NativeState | null {
  if (!isRecord(raw)) return null;
  const { network, remoteId, publishAt, syncedVersion, status } = raw;
  if (!isNativeNetwork(network)) return null;
  if (typeof remoteId !== 'string' || remoteId === '') return null;
  if (!isIsoDate(publishAt)) return null;
  if (!isCount(syncedVersion)) return null;
  if (!isNativeStatus(status)) return null;
  const state: NativeState = { network, remoteId, publishAt, syncedVersion, status };
  if (isHttpsUrl(raw.remoteUrl)) state.remoteUrl = raw.remoteUrl;
  if (isCount(raw.checks)) state.checks = raw.checks;
  if (isNativeFailureCode(raw.confirmFailureCode)) state.confirmFailureCode = raw.confirmFailureCode;
  if (typeof raw.outOfSyncReason === 'string' && raw.outOfSyncReason !== '') {
    state.outOfSyncReason = raw.outOfSyncReason;
  }
  if (typeof raw.resyncable === 'boolean') state.resyncable = raw.resyncable;
  if (isYoutubePrivacy(raw.privacy)) state.privacy = raw.privacy;
  return state;
}

function shifted(publishAt: number, minutes: number): Date {
  return new Date(publishAt + minutes * MINUTE_MS);
}

export function nativeEventTimes(publishAtIso: string, now: Date): NativeEventTimes | null {
  const publishAt = Date.parse(publishAtIso);
  if (Number.isNaN(publishAt)) return null;
  return {
    uploadAt: new Date(now.getTime()),
    accessCheckAt: shifted(publishAt, -ACCESS_CHECK_MINUTES),
    freezeAt: shifted(publishAt, -FREEZE_MINUTES),
    confirmAt: shifted(publishAt, CONFIRM_MINUTES),
  };
}

function confirmOffsetSeconds(checks: number): number {
  const extra = Math.min(Math.max(Math.trunc(checks), 0), NATIVE_CONFIRM_BACKOFF_SECONDS.length);
  let offset = CONFIRM_MINUTES * 60;
  for (let index = 0; index < extra; index += 1) offset += NATIVE_CONFIRM_BACKOFF_SECONDS[index] ?? 0;
  return offset;
}

export function nativeConfirmAt(publishAtIso: string, checks: number): Date | null {
  if (checks >= NATIVE_MAX_CONFIRM_CHECKS) return null;
  const publishAt = Date.parse(publishAtIso);
  if (Number.isNaN(publishAt)) return null;
  return new Date(publishAt + confirmOffsetSeconds(checks) * 1000);
}

function addMonths(from: Date, months: number): Date {
  const year = from.getUTCFullYear();
  const month = from.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(from.getUTCDate(), lastDay);
  return new Date(
    Date.UTC(year, month, day, from.getUTCHours(), from.getUTCMinutes(), from.getUTCSeconds(), from.getUTCMilliseconds()),
  );
}

export function facebookNativeWindow(kind: FacebookNativeKind, publishAtIso: string, now: Date): NativeWindow {
  if (kind === 'photo') return 'alarm';
  const publishAt = Date.parse(publishAtIso);
  if (Number.isNaN(publishAt)) return 'alarm';
  if (publishAt - now.getTime() < FACEBOOK_MIN_LEAD_MS) return 'alarm';
  const latest =
    kind === 'video'
      ? addMonths(now, FACEBOOK_VIDEO_MAX_MONTHS).getTime()
      : now.getTime() + FACEBOOK_FEED_MAX_DAYS * DAY_MS;
  return publishAt <= latest ? 'native' : 'alarm';
}

export function fanvueNativeWindow(publishAtIso: string, now: Date): NativeWindow {
  const publishAt = Date.parse(publishAtIso);
  if (Number.isNaN(publishAt)) return 'alarm';
  if (publishAt <= now.getTime()) return 'alarm';
  return publishAt <= now.getTime() + FANVUE_SCHEDULE_MAX_LEAD_MS ? 'native' : 'alarm';
}

export function youtubeNativeWindow(): NativeWindow {
  return 'native';
}

export function nativeWindowFor(
  network: NativeNetwork,
  kind: FacebookNativeKind,
  publishAtIso: string,
  now: Date,
): NativeWindow {
  if (network === 'youtube') return youtubeNativeWindow();
  if (network === 'fanvue') return fanvueNativeWindow(publishAtIso, now);
  return facebookNativeWindow(kind, publishAtIso, now);
}
