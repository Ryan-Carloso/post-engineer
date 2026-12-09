'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, ExternalLink } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CommunityLinks } from '@/components/ui/community-links';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import { useOnboardingWizardStore } from '@/lib/onboarding-wizard';
import { DISCORD_INVITE_URL, GITHUB_URL, whatsappUrl } from '@/lib/public-links';
import { isSocialProvider } from '@/lib/providers/registry';
import { useSocialAccountsQuery } from '@/lib/social-accounts-queries';
import { CREATE_POSTS_HREF } from './day-section';

export function WizardFooter({ children, showBack = true }: { children: ReactNode; showBack?: boolean }) {
  const { t } = useI18n();
  const step = useOnboardingWizardStore((s) => s.step);
  const back = useOnboardingWizardStore((s) => s.back);
  return (
    <div className="sticky bottom-0 z-10 -mx-6 mt-auto border-t border-line bg-background px-6 py-4">
      {children}
      {showBack && step > 1 ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mt-1 h-10 w-full text-muted-text"
          onClick={back}
          data-testid="onboarding-back"
        >
          <ArrowLeft aria-hidden />
          {t('onboarding.back')}
        </Button>
      ) : null}
    </div>
  );
}

export function WizardFinishStep() {
  const { t } = useI18n();
  const close = useOnboardingWizardStore((s) => s.close);
  const goTo = useOnboardingWizardStore((s) => s.goTo);
  const accountsQuery = useSocialAccountsQuery();

  const accounts = accountsQuery.data?.accounts;
  const labels =
    accounts === undefined
      ? []
      : Array.from(
        new Set(
          accounts.flatMap((account) =>
            isSocialProvider(account.provider) && account.status !== 'error'
              ? [PROVIDER_LABELS[account.provider]]
              : [],
          ),
        ),
      );
  const hasAccount = labels.length > 0;
  const unknown = accountsQuery.isError && accountsQuery.data === undefined;

  if (accountsQuery.isPending) {
    return (
      <DialogHeader>
        <DialogTitle className="text-2xl">{t('onboarding.step2Loading')}</DialogTitle>
        <DialogDescription className="text-base leading-6" role="status">
          {t('onboarding.step2Body')}
        </DialogDescription>
      </DialogHeader>
    );
  }

  let title = t('onboarding.step4MissingTitle');
  let body = t('onboarding.step4MissingBody');
  if (hasAccount) {
    title = t('onboarding.step4Title');
    body = t('onboarding.step4Body');
  }
  if (unknown) {
    title = t('onboarding.step4UnknownTitle');
    body = t('onboarding.step4UnknownBody');
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-2xl" data-testid="onboarding-finish-title">
          {title}
        </DialogTitle>
        <DialogDescription className="text-base leading-6">{body}</DialogDescription>
      </DialogHeader>
      {hasAccount ? (
        <ul className="grid gap-2 text-sm">
          <li className="flex items-center gap-1.5 font-semibold text-success">
            <Check className="size-4 shrink-0" aria-hidden />
            {t('onboarding.step4AccountReady', { providers: labels.join(', ') })}
          </li>
        </ul>
      ) : null}
      {hasAccount ? (
        <p className="text-sm text-muted-text">
          {t('onboarding.step4AssistantLater')}{' '}
          <Link href={CREATE_POSTS_HREF} target="_blank" rel="noreferrer" className="font-semibold underline">
            {t('onboarding.step4AssistantSetup')}
            <ExternalLink className="ml-1 inline size-3.5" aria-hidden />
          </Link>
        </p>
      ) : null}
      {unknown ? (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-sunken px-3 py-2 text-sm text-ink-soft">
          <span>{t('accounts.loadError')}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="shrink-0"
            onClick={() => void accountsQuery.refetch()}
          >
            {t('accounts.tryAgain')}
          </Button>
        </div>
      ) : null}
      {hasAccount ? (
        <CommunityLinks
          whatsappUrl={whatsappUrl(t('pricing.whatsappHelp'))}
          discordUrl={DISCORD_INVITE_URL}
          githubUrl={GITHUB_URL}
        />
      ) : null}
      <WizardFooter showBack={hasAccount || unknown}>
        {hasAccount || unknown ? (
          <Button type="button" size="lg" className="h-12 w-full text-base" onClick={close}>
            {t('onboarding.startPublishing')}
          </Button>
        ) : (
          <>
            <Button type="button" size="lg" className="h-12 w-full text-base" onClick={close}>
              {t('onboarding.step4DoLater')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-1 h-10 w-full text-muted-text"
              onClick={() => goTo(1)}
              data-testid="onboarding-connect-account-again"
            >
              {t('onboarding.step4ConnectAccount')}
            </Button>
          </>
        )}
      </WizardFooter>
    </>
  );
}
