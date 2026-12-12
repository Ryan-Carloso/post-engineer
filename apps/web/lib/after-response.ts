import 'server-only';

import { afterResponseOrAwait } from '@/lib/after-or-await';
import { logger } from '@/lib/logger';

export async function runAfterResponse(label: string, work: () => Promise<unknown>): Promise<void> {
  await afterResponseOrAwait(async () => {
    try {
      await work();
    } catch (error) {
      logger.error(`[after-response] ${label} failed`, error);
    }
  });
}
