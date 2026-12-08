'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, ExternalLink, Sparkles } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CommunityLinks } from '@/components/ui/community-links';
import { useApiKeysQuery } from '@/lib/api';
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

export function WizardStepOne() {
  const { t } = useI18n();
  const next = useOnboardingWizardStore((s) => s.next);
  return (
    <>
      <span className="flex size-12 items-center justify-center rounded-full bg-brand-soft text-brand">
        <Sparkles className="size-6" aria-hidden />
      </span>
      <DialogHeader>
        <DialogTitle className="text-2xl">{t('onboarding.step1Title')}</DialogTitle>
        <DialogDescription className="text-base leading-6">{t('onboarding.step1Body')}</DialogDescription>
      </DialogHeader>
      <WizardFooter>
        <Button type="button" size="lg" className="h-12 w-full text-base" onClick={next}>
          {t('onboarding.step1Continue')}
        </Button>
      </WizardFooter>
    </>
  );
}

const AGENT_STEP_KEYS = ['onboarding.step3Step1', 'onboarding.step3Step2', 'onboarding.step3Step3'] as const;

export function WizardStepThree() {
  const { t } = useI18n();
  const next = useOnboardingWizardStore((s) => s.next);
  const keysQuery = useApiKeysQuery();
  const hasKey = (keysQuery.data ?? []).some((key) => key.revokedAt === null);
  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-2xl">{t('onboarding.step3Title')}</DialogTitle>
        <DialogDescription className="text-base leading-6">{t('onboarding.step3Body')}</DialogDescription>
      </DialogHeader>
      <ol className="space-y-3">
        {AGENT_STEP_KEYS.map((key, index) => (
          <li key={key} className="flex gap-3 text-base text-primary">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-sunken text-xs font-semibold">
              {index + 1}
            </span>
            <span>{t(key)}</span>
          </li>
        ))}
      </ol>
      <Button asChild size="lg" variant="outline" className="h-12 w-full text-base">
        <Link href={CREATE_POSTS_HREF} target="_blank" rel="noreferrer">
          {t('onboarding.step3SetupLink')}
          <ExternalLink aria-hidden />
        </Link>
      </Button>
      {hasKey ? (
        <p className="flex items-center gap-1.5 text-sm font-semibold text-success">
          <Check className="size-4" aria-hidden />
          {t('onboarding.step3KeyReady')}
        </p>
      ) : null}
      <WizardFooter>
        <Button type="button" size="lg" className="h-12 w-full text-base" onClick={next}>
          {t('onboarding.continue')}
        </Button>
      </WizardFooter>
    </>
  );
}

export function WizardStepFour() {
  const { t } = useI18n();
  const close = useOnboardingWizardStore((s) => s.close);
  const goTo = useOnboardingWizardStore((s) => s.goTo);
  const accountsQuery = useSocialAccountsQuery();
  const keysQuery = useApiKeysQuery();

  const labels = Array.from(
    new Set(
      (accountsQuery.data?.accounts ?? []).flatMap((account) =>
        isSocialProvider(account.provider) && account.status !== 'error'
          ? [PROVIDER_LABELS[account.provider]]
          : [],
      ),
    ),
  );
  const hasAccount = labels.length > 0;
  const hasKey = (keysQuery.data ?? []).some((key) => key.revokedAt === null);
  const unknown = accountsQuery.isError && accountsQuery.data === undefined;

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
        <DialogTitle className="text-2xl">{title}</DialogTitle>
        <DialogDescription className="text-base leading-6">{body}</DialogDescription>
      </DialogHeader>
      {hasAccount ? (
        <ul className="grid gap-2 text-sm">
          <li className="flex items-center gap-1.5 font-semibold text-success">
            <Check className="size-4 shrink-0" aria-hidden />
            {t('onboarding.step4AccountReady', { providers: labels.join(', ') })}
          </li>
          {hasKey ? (
            <li className="flex items-center gap-1.5 font-semibold text-success">
              <Check className="size-4 shrink-0" aria-hidden />
              {t('onboarding.step4AssistantReady')}
            </li>
          ) : (
            <li className="text-muted-text">
              {t('onboarding.step4AssistantLater')}{' '}
              <Link
                href={CREATE_POSTS_HREF}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold underline"
              >
                {t('onboarding.step4AssistantSetup')}
                <span aria-hidden>↗</span>
              </Link>
            </li>
          )}
        </ul>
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
      <WizardFooter>
        {hasAccount || unknown ? (
          <Button type="button" size="lg" className="h-12 w-full text-base" onClick={close}>
            {t('onboarding.startPublishing')}
          </Button>
        ) : (
          <Button
            type="button"
            size="lg"
            className="h-12 w-full text-base"
            onClick={() => goTo(2)}
            data-testid="onboarding-connect-account-again"
          >
            {t('onboarding.step4ConnectAccount')}
          </Button>
        )}
      </WizardFooter>
    </>
  );
}
