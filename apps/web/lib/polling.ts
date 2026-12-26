import type { SlotRetryState } from './publisher/media-retention';

export const ACTIVE_POLL_INTERVAL_MS = 30_000;
export const PUBLISHING_POLL_INTERVAL_MS = 15_000;
export const PARKED_RETRY_POLL_INTERVAL_MS = 5 * 60_000;
export const MEDIA_URL_REFRESH_INTERVAL_MS = 60 * 60_000;
export const MEDIA_MIN_REMAINING_MS = MEDIA_URL_REFRESH_INTERVAL_MS + 5 * 60_000;
export const DUE_SOON_WINDOW_MS = 5 * 60_000;
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

type PollInterval = number | false;

interface MediaCarrier {
  media?: { url?: string | null } | null;
  customThumbnailUrl?: string | null;
}

interface PollableSlot extends MediaCarrier {
  status: string;
  slotAt: string;
}

function slotHasSignedMedia(slot: MediaCarrier): boolean {
  return (typeof slot.customThumbnailUrl === 'string' && slot.customThumbnailUrl.length > 0)
    || (slot.media !== null && slot.media !== undefined && typeof slot.media.url === 'string' && slot.media.url.length > 0);
}

function capForMediaRefresh(interval: PollInterval, hasMedia: boolean): PollInterval {
  if (!hasMedia) return interval;
  return interval === false ? MEDIA_URL_REFRESH_INTERVAL_MS : Math.min(interval, MEDIA_URL_REFRESH_INTERVAL_MS);
}

function readySlotPollInterval(slot: PollableSlot, now: number): PollInterval {
  const slotAt = Date.parse(slot.slotAt);
  if (!Number.isFinite(slotAt)) return false;
  if (slotAt <= now + DUE_SOON_WINDOW_MS) return ACTIVE_POLL_INTERVAL_MS;
  const untilDueSoon = slotAt - DUE_SOON_WINDOW_MS - now;
  return Math.min(MAX_TIMER_DELAY_MS, Math.max(ACTIVE_POLL_INTERVAL_MS, untilDueSoon));
}

function schedulePollInterval(
  slots: readonly PollableSlot[] | undefined,
  now: number,
): PollInterval {
  if (slots === undefined) return false;
  let interval: PollInterval = false;
  let hasMedia = false;
  for (const slot of slots) {
    if (slotHasSignedMedia(slot)) hasMedia = true;
    if (slot.status === 'publishing') return ACTIVE_POLL_INTERVAL_MS;
    if (slot.status !== 'ready') continue;
    const candidate = readySlotPollInterval(slot, now);
    if (candidate === false) continue;
    interval = interval === false ? candidate : Math.min(interval, candidate);
  }
  return capForMediaRefresh(interval, hasMedia);
}

export function scheduleStatusPollInterval(
  data: { upcoming?: readonly PollableSlot[]; recent?: readonly PollableSlot[]; hasPublishing?: boolean } | undefined,
  now = Date.now(),
): PollInterval {
  const interval = schedulePollInterval(data?.upcoming, now);
  if (data?.hasPublishing === true) {
    return interval === false ? ACTIVE_POLL_INTERVAL_MS : Math.min(interval, ACTIVE_POLL_INTERVAL_MS);
  }
  return interval;
}

export function scheduleRangePollInterval(
  data: { slots?: readonly PollableSlot[] } | undefined,
  now = Date.now(),
): PollInterval {
  return schedulePollInterval(data?.slots, now);
}

export function postDetailPollInterval(
  data: {
    slot?: {
      status?: string;
      slotAt?: string;
      media?: { url?: string | null } | null;
      customThumbnailUrl?: string | null;
      retry?: SlotRetryState;
    };
  } | null | undefined,
  now = Date.now(),
): PollInterval {
  const slot = data?.slot;
  if (slot === undefined) return false;
  if (slot.status === 'publishing') {
    return slot.retry === 'available' || slot.retry === 'media_expired'
      ? PARKED_RETRY_POLL_INTERVAL_MS
      : PUBLISHING_POLL_INTERVAL_MS;
  }
  let interval: PollInterval = false;
  if (slot.status === 'ready' && typeof slot.slotAt === 'string') {
    interval = readySlotPollInterval({ status: 'ready', slotAt: slot.slotAt }, now);
  }
  return capForMediaRefresh(interval, slotHasSignedMedia(slot));
}
