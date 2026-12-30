'use client';

import type { ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { accountOption, PROVIDER_LABELS } from '@/lib/account-options';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { usePinterestBoardDialog } from '@/lib/pinterest-boards';
import type { PublicAccountItem } from '@/lib/providers/registry';
import { cn } from '@/lib/utils';

const REASON_KEYS: Record<NonNullable<PublicAccountItem['statusReason']>, TranslationKey> = {
  token_undecryptable: 'accounts.brokenUndecryptable',
  unauthorized: 'accounts.brokenUnauthorized',
  email_not_verified: 'accounts.brokenEmail',
  account_suspended: 'accounts.brokenSuspended',
  insufficient_scopes: 'accounts.brokenScopes',
  invalid_site_url: 'accounts.brokenSiteUrl',
};

interface AccountIssue {
  key: TranslationKey;
  tone: string;
  missingBoard?: boolean;
}

function issueOf(account: PublicAccountItem): AccountIssue | null {
  if (account.status === 'error') {
    const key = account.statusReason === undefined ? 'accounts.brokenUnknown' : REASON_KEYS[account.statusReason];
    return { key, tone: 'text-destructive' };
  }
  if (account.provider === '3speak' && account.pausedReason === 'rc_quota') {
    return { key: 'accounts.threespeakRcQuotaPaused', tone: 'text-warning' };
  }
  if (account.provider === 'pinterest' && account.defaultBoard === undefined) {
    return { key: 'accounts.boardMissing', tone: 'text-warning', missingBoard: true };
  }
  return null;
}

export function AccountIssues({ accounts }: { accounts: readonly PublicAccountItem[] }): ReactNode {
  const { t } = useI18n();
  const openBoardDialog = usePinterestBoardDialog((state) => state.open);
  const issues = accounts.flatMap((account) => {
    const issue = issueOf(account);
    return issue === null ? [] : [{ ...issue, account }];
  });
  if (issues.length === 0) return null;
  return (
    <ul className="space-y-1.5" data-testid="account-issues">
      {issues.map(({ account, key, tone, missingBoard = false }) => {
        const { id, label } = accountOption(account);
        const network = PROVIDER_LABELS[account.provider];
        return (
          <li key={`${account.provider}:${id}`} className={cn('flex items-start gap-2 text-sm', tone)}>
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 wrap-break-word">
              <strong className="font-semibold">{network} (<span data-ui-diff-mask="">{label}</span>):</strong>{' '}
              {t(key, { network })}
              {missingBoard ? (
                <>
                  {' '}
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto min-h-0 p-0 text-sm font-semibold text-warning underline"
                    onClick={() => openBoardDialog({ accountId: id, onlyIfMissing: false })}
                  >
                    {t('accounts.boardChoose')}
                  </Button>
                </>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
