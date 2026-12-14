import { isWakeupDispatch } from './dispatch/config';

export interface SlotDispatch {
  scheduled: boolean;
  nativeYouTubeAt: string | null;
}

const ALARMED_STATUSES: readonly string[] = ['ready', 'publishing'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function nativeYouTubePublishAt(outcomes: unknown): string | null {
  if (!Array.isArray(outcomes)) return null;
  for (const item of outcomes) {
    if (!isRecord(item) || !isRecord(item.native)) continue;
    const native = item.native;
    if (native.network === 'youtube' && native.status === 'scheduled' && typeof native.publishAt === 'string') {
      return native.publishAt;
    }
  }
  return null;
}

export function slotDispatchState(
  row: {
    status: string;
    dispatchSetAt: string | null | undefined;
    dispatchAt?: string | null;
    nativeYouTubeAt?: string | null;
  },
  wakeup: boolean = isWakeupDispatch(),
): SlotDispatch | undefined {
  if (!wakeup || !ALARMED_STATUSES.includes(row.status)) return undefined;
  const nativeYouTubeAt = typeof row.nativeYouTubeAt === 'string' && row.nativeYouTubeAt !== '' ? row.nativeYouTubeAt : null;
  const midClaim = row.status === 'publishing' && typeof row.dispatchAt === 'string' && row.dispatchAt !== '';
  const alarmConfirmed = typeof row.dispatchSetAt === 'string';
  return {
    scheduled: nativeYouTubeAt !== null || midClaim || alarmConfirmed,
    nativeYouTubeAt,
  };
}
