import { slotWakeupKey } from '@/lib/dispatch/keys';
import type { WakeupClient } from '@/lib/dispatch/wakeup-client';

export const DELETED_SLOT_CANCEL_VERSION = Number.MAX_SAFE_INTEGER;
const FIRST_DISPATCH_VERSION = 1;

export interface SlotDispatchRow {
  status: string;
  dispatchAt: string | null;
  dispatchVersion: number;
}

export interface SlotDispatchStore {
  readSlotDispatch(slotId: string): Promise<SlotDispatchRow | null>;
  confirmSlotDispatch(slotId: string, version: number, at: Date): Promise<void>;
}

export interface SlotDispatchLogger {
  warn(message: string, metadata?: Record<string, unknown>): unknown;
}

export interface SlotDispatchDeps {
  store: SlotDispatchStore;
  wakeup: WakeupClient;
  clock: () => Date;
  logger: SlotDispatchLogger;
}

export type SlotDispatchResult = 'scheduled' | 'cancelled' | 'failed';

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

export async function syncSlotDispatchWith(deps: SlotDispatchDeps, slotId: string): Promise<SlotDispatchResult> {
  const key = slotWakeupKey(slotId);
  try {
    const row = await deps.store.readSlotDispatch(slotId);
    if (row === null) {
      await deps.wakeup.cancel(key, DELETED_SLOT_CANCEL_VERSION);
      return 'cancelled';
    }
    if (row.dispatchAt === null && row.dispatchVersion <= FIRST_DISPATCH_VERSION) return 'cancelled';
    if (row.dispatchAt === null) {
      await deps.wakeup.cancel(key, row.dispatchVersion);
      await deps.store.confirmSlotDispatch(slotId, row.dispatchVersion, deps.clock());
      return 'cancelled';
    }
    await deps.wakeup.set(key, new Date(row.dispatchAt), row.dispatchVersion);
    await deps.store.confirmSlotDispatch(slotId, row.dispatchVersion, deps.clock());
    return 'scheduled';
  } catch (error) {
    deps.logger.warn('[dispatch] slot alarm not set; the owner sees it as not scheduled until it is set again', {
      slotId,
      error: describe(error),
    });
    return 'failed';
  }
}

export async function syncSlotsDispatchWith(
  deps: SlotDispatchDeps,
  slotIds: readonly string[],
): Promise<SlotDispatchResult[]> {
  const unique = [...new Set(slotIds)];
  return Promise.all(unique.map((slotId) => syncSlotDispatchWith(deps, slotId)));
}
