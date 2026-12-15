export const ACTIVE_POLL_INTERVAL_MS = 30_000;
export const PUBLISHING_POLL_INTERVAL_MS = 15_000;
export const IDLE_POLL_INTERVAL_MS = 10 * 60_000;
export const DUE_SOON_WINDOW_MS = 5 * 60_000;

interface PollableSlot {
  status: string;
  slotAt: string;
}

function slotNeedsActivePolling(slot: PollableSlot, now: number): boolean {
  if (slot.status === 'publishing') return true;
  if (slot.status !== 'ready') return false;
  const slotAt = Date.parse(slot.slotAt);
  return Number.isFinite(slotAt) && slotAt <= now + DUE_SOON_WINDOW_MS;
}

function schedulePollInterval(
  slots: readonly PollableSlot[] | undefined,
  now: number,
): number {
  return slots?.some((slot) => slotNeedsActivePolling(slot, now)) === true
    ? ACTIVE_POLL_INTERVAL_MS
    : IDLE_POLL_INTERVAL_MS;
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
  if (slot.status === 'ready' && typeof slot.slotAt === 'string' && slotNeedsActivePolling({ status: 'ready', slotAt: slot.slotAt }, now)) {
    return ACTIVE_POLL_INTERVAL_MS;
  }
  return IDLE_POLL_INTERVAL_MS;
}
