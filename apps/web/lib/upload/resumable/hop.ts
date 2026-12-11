import type { ThreespeakTusState } from '@/lib/threespeak';
import { attachedUploadState } from './driver';
import type { LinkedInUploadState } from './linkedin';
import type { UploadDeadline } from './types';
import type { YouTubeUploadState } from './youtube';

export type ResumableUploadState = YouTubeUploadState | LinkedInUploadState | ThreespeakTusState;

export interface UploadHop {
  deadline?: UploadDeadline;
  states?: Readonly<Record<string, ResumableUploadState | undefined>>;
}

export interface PendingUpload {
  accountId: string;
  state: ResumableUploadState;
  reason: 'deadline' | 'failed';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isHttpsUrl(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('https://');
}

function isLinkedInPart(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const etagOk = value.etag === null || (typeof value.etag === 'string' && value.etag !== '');
  return isHttpsUrl(value.url) && isCount(value.first) && isCount(value.last) && value.last >= value.first && etagOk;
}

function isOffsetState(raw: Record<string, unknown>, urlKey: 'sessionUri' | 'uploadUrl'): boolean {
  return isHttpsUrl(raw[urlKey]) && isCount(raw.offset) && isCount(raw.total) && raw.offset <= raw.total;
}

function isLinkedInState(raw: Record<string, unknown>): boolean {
  const expiresOk = raw.expiresAt === null || isCount(raw.expiresAt);
  return (
    typeof raw.video === 'string' &&
    typeof raw.uploadToken === 'string' &&
    isCount(raw.total) &&
    expiresOk &&
    Array.isArray(raw.parts) &&
    raw.parts.length > 0 &&
    raw.parts.every(isLinkedInPart)
  );
}

export function parseUploadState(raw: unknown): ResumableUploadState | null {
  if (!isRecord(raw) || raw.v !== 1 || !isCount(raw.restarts)) return null;
  if (raw.kind === 'youtube' && isOffsetState(raw, 'sessionUri')) return raw as unknown as YouTubeUploadState;
  if (raw.kind === '3speak' && isOffsetState(raw, 'uploadUrl')) return raw as unknown as ThreespeakTusState;
  if (raw.kind === 'linkedin' && isLinkedInState(raw)) return raw as unknown as LinkedInUploadState;
  return null;
}

export function hopState<K extends ResumableUploadState['kind']>(
  hop: UploadHop | undefined,
  accountId: string,
  kind: K,
): Extract<ResumableUploadState, { kind: K }> | undefined {
  const state = hop?.states?.[accountId];
  if (state === undefined || state.kind !== kind) return undefined;
  return state as Extract<ResumableUploadState, { kind: K }>;
}

export function pendingAfterFailure(accountId: string, error: unknown): PendingUpload | null {
  const state = parseUploadState(attachedUploadState(error));
  return state === null ? null : { accountId, state, reason: 'failed' };
}
