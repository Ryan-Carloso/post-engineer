import { nativeTargetOf, type NativeOutcome, type NativeSyncDeps, type NativeSyncSlot } from '@/lib/native/sync';
import { nativeEventTimes } from '@/lib/native/types';

export type NativeRemovalCheck = 'remove' | 'published' | 'uncertain';

export async function checkNativeRemoval(
  outcome: NativeOutcome,
  slot: NativeSyncSlot,
  deps: NativeSyncDeps,
): Promise<NativeRemovalCheck> {
  const now = deps.clock();
  const times = nativeEventTimes(outcome.native.publishAt, now);
  if (times === null) return 'uncertain';
  if (Date.parse(outcome.native.publishAt) <= now.getTime()) return 'published';
  if (times.freezeAt.getTime() <= now.getTime()) return 'uncertain';
  const reading = await deps.adapter(outcome.native.network).read(nativeTargetOf(outcome, slot, slot.userId));
  if (!reading.ok) return reading.code === 'not_found' ? 'remove' : 'uncertain';
  if (reading.value.status === 'published') return 'published';
  return reading.value.status === 'pending' ? 'uncertain' : 'remove';
}
