import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { isWakeupDispatch, readWakeupConfig } from '@/lib/dispatch/config';
import {
  syncSlotDispatchWith,
  syncSlotsDispatchWith,
  type SlotDispatchDeps,
  type SlotDispatchResult,
  type SlotDispatchStore,
} from '@/lib/dispatch/slot-dispatch';
import { createWakeupClient, type WakeupClient } from '@/lib/dispatch/wakeup-client';
import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

export function createSlotDispatchStore(supabase: SupabaseClient): SlotDispatchStore {
  return {
    async readSlotDispatch(slotId) {
      const { data, error } = await supabase
        .from('scheduled_posts')
        .select('status, dispatch_at, dispatch_version')
        .eq('id', slotId)
        .maybeSingle();
      if (error) throw new Error(`scheduled_posts dispatch read failed: ${error.message}`);
      if (data === null) return null;
      return {
        status: String(data.status),
        dispatchAt: typeof data.dispatch_at === 'string' ? data.dispatch_at : null,
        dispatchVersion: Number(data.dispatch_version),
      };
    },
    async confirmSlotDispatch(slotId, version, at) {
      const { error } = await supabase
        .from('scheduled_posts')
        .update({ dispatch_set_at: at.toISOString() })
        .eq('id', slotId)
        .eq('dispatch_version', version);
      if (error) throw new Error(`scheduled_posts dispatch confirm failed: ${error.message}`);
    },
  };
}

export function defaultWakeupClient(): WakeupClient {
  return createWakeupClient(readWakeupConfig());
}

function defaultDeps(): SlotDispatchDeps {
  return {
    store: createSlotDispatchStore(createSupabaseServiceClient()),
    wakeup: defaultWakeupClient(),
    clock: () => new Date(),
    logger,
  };
}

function openDeps(slotIds: readonly string[]): SlotDispatchDeps | null {
  try {
    return defaultDeps();
  } catch (error) {
    logger.warn('[dispatch] slot alarms not set; wake-up dispatch could not start', {
      slotIds: [...slotIds],
      error: error instanceof Error ? error.message : 'unknown error',
    });
    return null;
  }
}

export async function syncSlotDispatch(slotId: string): Promise<SlotDispatchResult | 'interval'> {
  if (!isWakeupDispatch()) return 'interval';
  const deps = openDeps([slotId]);
  if (deps === null) return 'failed';
  return syncSlotDispatchWith(deps, slotId);
}

export async function syncSlotsDispatch(slotIds: readonly string[]): Promise<Array<SlotDispatchResult | 'interval'>> {
  if (!isWakeupDispatch()) return slotIds.map(() => 'interval');
  if (slotIds.length === 0) return [];
  const deps = openDeps(slotIds);
  if (deps === null) return slotIds.map(() => 'failed');
  return syncSlotsDispatchWith(deps, slotIds);
}
