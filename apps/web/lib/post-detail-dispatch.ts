import { isWakeupDispatch } from './dispatch/config';

export interface SlotDispatch {
  scheduled: boolean;
}

const ALARMED_STATUSES: readonly string[] = ['ready', 'publishing'];

export function slotDispatchState(
  row: { status: string; dispatchSetAt: string | null | undefined },
  wakeup: boolean = isWakeupDispatch(),
): SlotDispatch | undefined {
  if (!wakeup || !ALARMED_STATUSES.includes(row.status)) return undefined;
  return { scheduled: typeof row.dispatchSetAt === 'string' };
}
