import type { AccountNeedsReconnectWarning } from '@/lib/account-needs-reconnect';
import type { NearDuplicateCopyWarning } from '@/lib/contracts/schedule-warnings';

type PublishExistingWarning = AccountNeedsReconnectWarning | NearDuplicateCopyWarning;

export function warningsField(
  ...warnings: Array<PublishExistingWarning | null>
): { warnings?: PublishExistingWarning[] } {
  const present = warnings.filter((warning): warning is PublishExistingWarning => warning !== null);
  return present.length === 0 ? {} : { warnings: present };
}
