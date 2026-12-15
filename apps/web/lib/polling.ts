export const ACTIVE_POLL_INTERVAL_MS = 30_000;
export const PUBLISHING_POLL_INTERVAL_MS = 15_000;
export const DUE_SOON_WINDOW_MS = 5 * 60_000;
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

type PollInterval = number | false;

interface PollableSlot {
  status: string;
  slotAt: string;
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
  for (const slot of slots) {
    if (slot.status === 'publishing') return ACTIVE_POLL_INTERVAL_MS;
    if (slot.status !== 'ready') continue;
    const candidate = readySlotPollInterval(slot, now);
    if (candidate === false) continue;
    interval = interval === false ? candidate : Math.min(interval, candidate);
  }
  return interval;
}

export function scheduleStatusPollInterval(
  data: { upcoming?: readonly PollableSlot[] } | undefined,
  now = Date.now(),
): PollInterval {
  return schedulePollInterval(data?.upcoming, now);
}

export function scheduleRangePollInterval(
  data: { slots?: readonly PollableSlot[] } | undefined,
  now = Date.now(),
): PollInterval {
  return schedulePollInterval(data?.slots, now);
}

export function postDetailPollInterval(
  data: { slot?: { status?: string; slotAt?: string } } | null | undefined,
  now = Date.now(),
): PollInterval {
  const slot = data?.slot;
  if (slot === undefined) return false;
  if (slot.status === 'publishing') return PUBLISHING_POLL_INTERVAL_MS;
  if (slot.status === 'ready' && typeof slot.slotAt === 'string') {
    return readySlotPollInterval({ status: 'ready', slotAt: slot.slotAt }, now);
  }
  return false;
}
