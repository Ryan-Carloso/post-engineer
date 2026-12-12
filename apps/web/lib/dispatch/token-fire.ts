import 'server-only';

import { fireTime } from '@/lib/dispatch/alarm-sync';
import { resyncTokenAlarm } from '@/lib/dispatch/token-alarm';
import { flushPostHog } from '@/lib/posthog-server';
import type { TokenRefreshResult } from '@/lib/social-token-refresh';
import { refreshTokenIfNeeded } from '@/lib/social-token-refresh-deps';

export async function answerTokenFire(
  accountId: string,
  firedAt: Date,
  now: Date = new Date(),
): Promise<TokenRefreshResult | 'not_due'> {
  const at = fireTime(firedAt, now);
  const result = await refreshTokenIfNeeded(accountId, () => at);
  if (result === 'not_due') await resyncTokenAlarm(accountId, firedAt);
  if (result === 'failed' || result === 'unauthorized') await flushPostHog();
  return result;
}
