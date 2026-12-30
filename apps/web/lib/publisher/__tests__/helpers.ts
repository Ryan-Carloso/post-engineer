import { vi } from 'vitest';
import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/contracts/providers';
import type { PublisherStore, VideoUploadRecord } from '@/lib/publisher/store-types';
import type { PublishSchedule, PublishSlot } from '@/lib/publisher/types';

export const NOW = new Date('2026-11-27T12:00:00.000Z');
export const USER_ID = 'user-1';
export const SLOT_ID = 'slot-1';
export const UPLOAD_ID = '00000000-0000-4000-8000-0000000000a1';
export const PERSONA_ID = 'persona-1';

export function emptyAccountIds(): Record<SocialProvider, string[]> {
  const ids = {} as Record<SocialProvider, string[]>;
  for (const provider of SOCIAL_PROVIDERS) ids[provider] = [];
  return ids;
}

export function makeSchedule(overrides: Partial<PublishSchedule> = {}): PublishSchedule {
  return {
    id: 'schedule-1',
    userId: USER_ID,
    personaId: PERSONA_ID,
    providers: ['youtube'],
    accountIds: { ...emptyAccountIds(), youtube: ['yt-1'] },
    pinterestBoardId: null,
    personaName: 'Maya',
    aiLabel: false,
    ...overrides,
  };
}

export function makeSlot(overrides: Partial<PublishSlot> = {}): PublishSlot {
  const mediaRef = overrides.mediaRef === undefined ? UPLOAD_ID : overrides.mediaRef;
  return {
    id: SLOT_ID,
    userId: USER_ID,
    title: 'Porto in one minute',
    description: 'A short guide to Porto',
    firstComment: null,
    mediaKind: 'upload',
    mediaRef: UPLOAD_ID,
    mediaRefs: mediaRef === null ? [] : [mediaRef],
    mediaContentType: 'video/mp4',
    mediaClaimedAt: null,
    outcomes: [],
    attempts: 0,
    resumed: false,
    schedule: makeSchedule(),
    ...overrides,
  };
}

export function readyUpload(overrides: Partial<VideoUploadRecord> = {}): VideoUploadRecord {
  return {
    id: UPLOAD_ID,
    user_id: USER_ID,
    status: 'ready',
    storage_path: `${USER_ID}/${UPLOAD_ID}.mp4`,
    declared_content_type: 'video/mp4',
    detected_content_type: 'video/mp4',
    size_bytes: 12,
    consumed_at: null,
    ...overrides,
  };
}

export const MP4_BYTES = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109]);

export function mediaFile(bytes: Uint8Array<ArrayBuffer> = MP4_BYTES) {
  return { blob: new Blob([bytes]), release: vi.fn(async () => undefined) };
}

export function makeStore(overrides: Partial<PublisherStore> = {}): PublisherStore & {
  updates: Array<Record<string, unknown>>;
} {
  const updates: Array<Record<string, unknown>> = [];
  const store: PublisherStore = {
    claimNextSlot: vi.fn(async () => null),
    expireInactiveReadySlots: vi.fn(async () => []),
    personaBoundAccounts: vi.fn(async () => ({ youtube: ['yt-1', 'yt-2'], bluesky: ['bs-1'] })),
    updateSlot: vi.fn(async (_slotId: string, fields: Record<string, unknown>) => {
      updates.push(JSON.parse(JSON.stringify(fields)));
    }),
    getSlotMediaClaimedAt: vi.fn(async () => null),
    getVideoUpload: vi.fn(async () => readyUpload()),
    claimVideoUpload: vi.fn(async (_id: string, now: Date) => readyUpload({ status: 'consumed', consumed_at: now.toISOString() })),
    downloadStorageObject: vi.fn(async () => MP4_BYTES),
    openVideoUpload: vi.fn(async () => mediaFile()),
    removeStorageObject: vi.fn(async () => true),
    retainSlotMedia: vi.fn(async () => undefined),
    markScriptUsed: vi.fn(async () => undefined),
    ...overrides,
  };
  return Object.assign(store, { updates });
}
