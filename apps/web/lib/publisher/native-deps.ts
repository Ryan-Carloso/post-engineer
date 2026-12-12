import type { NativeAdapter } from '@/lib/native/adapter';
import type { NativeNetwork } from '@/lib/native/types';

export interface NativePublisherDeps {
  adapter(network: NativeNetwork): NativeAdapter;
  accessUntil(userId: string): Promise<Date | null>;
  expireSlot(slotId: string): Promise<void>;
}
