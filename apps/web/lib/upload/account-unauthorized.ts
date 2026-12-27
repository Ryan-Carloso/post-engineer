import { runAfterResponse } from '../after-response';
import { trackApiEvent } from '../analytics';
import { classifyAccountBreak, httpStatusOf, isUnauthorizedError } from '../account-break';
import { recordAccountBreakReason } from '../account-break-reason';
import { markAccountNeedsReconnect } from '../account-needs-reconnect';
import { logger } from '../logger';
import { notifyAccountBreak } from '../owner-alert-mail';
import type { SocialProvider } from '../providers/registry';

export { httpStatusOf, isMetaInvalidToken, isUnauthorizedError } from '../account-break';

export const PUBLISH_ACCOUNT_UNAUTHORIZED_EVENT = 'publish_account_unauthorized';

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'Error';
}

export function rememberDeadCredential(
  provider: SocialProvider,
  accountId: string,
  ownerUserId: string,
): void {
  void runAfterResponse('mark account needs reconnect', () => markAccountNeedsReconnect(ownerUserId, provider, accountId));
}

export function reportAccountUnauthorized(
  provider: SocialProvider,
  accountId: string,
  ownerUserId: string,
  error: unknown,
): void {
  if (isUnauthorizedError(error)) {
    const record = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : {};
    const providerCode = typeof record.providerCode === 'number' ? record.providerCode : undefined;
    const providerSubcode = typeof record.providerSubcode === 'number' ? record.providerSubcode : undefined;
    trackApiEvent(PUBLISH_ACCOUNT_UNAUTHORIZED_EVENT, {
      provider,
      account_id: accountId,
      user_id: ownerUserId,
      status: httpStatusOf(error) ?? 401,
      ...(providerCode === undefined ? {} : { provider_code: providerCode }),
      ...(providerSubcode === undefined ? {} : { provider_subcode: providerSubcode }),
    });
  }
  const breakClass = classifyAccountBreak(error);
  if (breakClass === 'unauthorized' || breakClass === 'token_undecryptable' || breakClass === 'insufficient_scopes' || breakClass === 'invalid_site_url') {
    rememberDeadCredential(provider, accountId, ownerUserId);
  }
  if (breakClass === null) return;
  void runAfterResponse('account break alert', async () => {
    try {
      await Promise.all([
        notifyAccountBreak({ userId: ownerUserId, provider, accountId, error }),
        recordAccountBreakReason(ownerUserId, provider, accountId, error),
      ]);
    } catch (notifyError) {
      logger.error('[ACCOUNT] Owner alert failed', new Error(errorName(notifyError)));
    }
  });
}
