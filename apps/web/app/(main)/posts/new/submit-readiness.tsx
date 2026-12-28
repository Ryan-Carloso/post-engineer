'use client';

import { useMemo } from 'react';

import { useI18n } from '@/lib/i18n/provider';
import {
  missingSubmissionIssues,
  type ComposerDraft,
  type ComposerIssue,
} from '@/lib/post-composer/compose';
import {
  totalBoundAccounts,
  type PersonaDefaultAccounts,
} from '@/lib/persona-publishing-accounts';
import type { AccountsEmptyReason } from './account-field';
import { pruneDisconnectedAccounts } from './composer-accounts';

export function resolveEmptyReason(
  accountsCount: number,
  boundAccounts: PersonaDefaultAccounts | null,
  mediaKind: ComposerDraft['mediaKind'],
): AccountsEmptyReason {
  if (accountsCount === 0) return 'none';
  if (boundAccounts !== null && totalBoundAccounts(boundAccounts) === 0) return 'persona';
  return mediaKind === 'image' ? 'image' : 'disconnected';
}

export function useMissingSubmissionIssues(
  draft: ComposerDraft,
  connectedAccountIds: Set<string>,
  boundAccounts: PersonaDefaultAccounts | null,
): ComposerIssue[] {
  return useMemo(
    () =>
      missingSubmissionIssues(
        { ...draft, accounts: pruneDisconnectedAccounts(draft.accounts, connectedAccountIds) },
        { now: new Date(), boundAccounts },
      ),
    [draft, connectedAccountIds, boundAccounts],
  );
}

export function MissingIssuesHint({ issues }: { issues: ComposerIssue[] }) {
  const { t } = useI18n();
  if (issues.length === 0) return null;
  return (
    <div id="composer-submit-hint" data-testid="composer-submit-hint" className="mt-2 px-1">
      <p className="text-xs font-semibold text-muted-foreground">{t('composer.submitMissingTitle')}</p>
      <ul className="mt-1 list-inside list-disc text-xs text-muted-foreground">
        {issues.map((issue) => (
          <li key={`${issue.field}-${issue.key}`}>{t(issue.key, issue.vars)}</li>
        ))}
      </ul>
    </div>
  );
}
