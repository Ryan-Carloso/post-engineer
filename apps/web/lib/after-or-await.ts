import 'server-only';

import { after } from 'next/server';

function scheduledAfterResponse(task: () => Promise<void>): boolean {
  try {
    after(task);
    return true;
  } catch {
    return false;
  }
}

export async function afterResponseOrAwait(task: () => Promise<void>): Promise<void> {
  if (scheduledAfterResponse(task)) return;
  await task();
}
