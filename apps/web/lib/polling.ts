export const ACTIVE_POLL_INTERVAL_MS = 30_000;
export const PUBLISHING_POLL_INTERVAL_MS = 15_000;
export const IDLE_POLL_INTERVAL_MS = 10 * 60_000;
export const DUE_SOON_WINDOW_MS = 5 * 60_000;

interface PollableSlot {
  status: string;
  slotAt: string;
}

function readySlotPollInterval(slot: PollableSlot, now: number): number {
  const slotAt = Date.parse(slot.slotAt);
  if (!Number.isFinite(slotAt)) return IDLE_POLL_INTERVAL_MS;
  if (slotAt <= now + DUE_SOON_WINDOW_MS) return ACTIVE_POLL_INTERVAL_MS;
  const untilDueSoon = slotAt - DUE_SOON_WINDOW_MS - now;
  return Math.min(IDLE_POLL_INTERVAL_MS, Math.max(ACTIVE_POLL_INTERVAL_MS, untilDueSoon));
}

function schedulePollInterval(
  slots: readonly PollableSlot[] | undefined,
  now: number,
): number {
  if (slots === undefined) return IDLE_POLL_INTERVAL_MS;
  let interval = IDLE_POLL_INTERVAL_MS;
  for (const slot of slots) {
    if (slot.status === 'publishing') return ACTIVE_POLL_INTERVAL_MS;
    if (slot.status !== 'ready') continue;
    interval = Math.min(interval, readySlotPollInterval(slot, now));
  }
  return interval;
}

export function scheduleStatusPollInterval(
  data: { upcoming?: readonly PollableSlot[] } | undefined,
  now = Date.now(),
): number {
  return schedulePollInterval(data?.upcoming, now);
}

export function scheduleRangePollInterval(
  data: { slots?: readonly PollableSlot[] } | undefined,
  now = Date.now(),
): number {
  return schedulePollInterval(data?.slots, now);
}

export function postDetailPollInterval(
  data: { slot?: { status?: string; slotAt?: string } } | null | undefined,
  now = Date.now(),
): number {
  const slot = data?.slot;
  if (slot === undefined) return IDLE_POLL_INTERVAL_MS;
  if (slot.status === 'publishing') return PUBLISHING_POLL_INTERVAL_MS;
  if (slot.status === 'ready' && typeof slot.slotAt === 'string') {
    return readySlotPollInterval({ status: 'ready', slotAt: slot.slotAt }, now);
  }
  return IDLE_POLL_INTERVAL_MS;
}
