import 'server-only';

import { recordAccountBreakReason } from '@/lib/account-break-reason';
import { markAccountNeedsReconnect } from '@/lib/account-needs-reconnect';
import { notifyAccountBreak } from '@/lib/owner-alert-mail';
import type { SocialProvider } from '@/lib/providers/registry';

export interface BrokenAccount {
  userId: string;
  provider: SocialProvider;
  accountId: string;
  socialAccountId?: string;
}

export async function reportBrokenAccount(account: BrokenAccount, error: unknown): Promise<void> {
  await markAccountNeedsReconnect(account.userId, account.provider, account.accountId);
  await recordAccountBreakReason(account.userId, account.provider, account.accountId, error);
  await notifyAccountBreak({ ...account, error });
}
