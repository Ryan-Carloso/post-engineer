import 'server-only';

import { isWakeupDispatch } from '@/lib/dispatch/config';

export function isSchedulerEnabled(): boolean {
  if (isWakeupDispatch()) return false;
  const flag = process.env.SCHEDULER_ENABLED;
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return process.env.NODE_ENV === 'production';
}
