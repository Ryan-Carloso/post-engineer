'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Circle, Star, TriangleAlert } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import { useOnboardingWizardStore } from '@/lib/onboarding-wizard';
import { GITHUB_URL } from '@/lib/public-links';
import { isSocialProvider } from '@/lib/providers/registry';
import { usePersonasQuery } from '@/lib/api';
import { personaKitHref } from '@/lib/persona-kit';
import { useSocialAccountsQuery } from '@/lib/social-accounts-queries';
import { NEW_POST_HREF } from './day-section';
import { PanelHeader } from '@/components/ui/panel';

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

function SkipButton({ labelKey }: { labelKey: 'onboarding.skipLater' | 'onboarding.step3Skip' }) {
  const { t } = useI18n();
  const next = useOnboardingWizardStore((s) => s.next);
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="mt-1 h-10 w-full text-muted-text"
      onClick={next}
      data-testid="onboarding-skip"
    >
      {t(labelKey)}
    </Button>
  );
}

export function WizardWelcomeStep() {
  const { t } = useI18n();
  const next = useOnboardingWizardStore((s) => s.next);
  return (
    <>
      <PanelHeader>
        <DialogTitle className="text-2xl">{t('onboarding.step1Title')}</DialogTitle>
        <DialogDescription className="text-base leading-6">{t('onboarding.step1Body')}</DialogDescription>
      </PanelHeader>
      <div className="rounded-xl border border-line bg-card px-4 py-3">
        <p className="font-semibold text-ink">{t('onboarding.step1AgentTitle')}</p>
        <p className="mt-1 text-sm leading-5 text-muted-text">{t('onboarding.step1AgentBody')}</p>
      </div>
      <p className="text-sm leading-5 text-muted-text">{t('onboarding.step1Example')}</p>
      <WizardFooter showBack={false}>
        <Button type="button" size="lg" className="h-12 w-full text-base" onClick={next}>
          {t('onboarding.step1Cta')}
        </Button>
        <SkipButton labelKey="onboarding.skipLater" />
      </WizardFooter>
    </>
  );
}

export function WizardFirstPostStep() {
  const { t } = useI18n();
  const close = useOnboardingWizardStore((s) => s.close);
  const items = [
    t('onboarding.step3Item1'),
    t('onboarding.step3Item2'),
    t('onboarding.step3Item3'),
    t('onboarding.step3Item4'),
  ];
  return (
    <>
      <PanelHeader>
        <DialogTitle className="text-2xl">{t('onboarding.step3Title')}</DialogTitle>
        <DialogDescription className="text-base leading-6">{t('onboarding.step3Body')}</DialogDescription>
      </PanelHeader>
      <ol className="grid gap-3">
        {items.map((item, index) => (
          <li key={item} className="flex items-center gap-3 text-base text-ink">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand font-bold text-white">
              {index + 1}
            </span>
            {item}
          </li>
        ))}
      </ol>
      <div className="rounded-xl border border-line bg-card px-4 py-3">
        <p className="font-semibold text-ink">{t('onboarding.step3AbTitle')}</p>
        <p className="mt-1 text-sm leading-5 text-muted-text">{t('onboarding.step3AbBody')}</p>
      </div>
      <WizardFooter>
        <Button asChild size="lg" className="h-12 w-full text-base">
          <Link href={NEW_POST_HREF} onClick={close} data-testid="onboarding-first-post">
            {t('onboarding.step3Cta')}
          </Link>
        </Button>
        <SkipButton labelKey="onboarding.step3Skip" />
      </WizardFooter>
    </>
  );
}

export function WizardAgentStep() {
  const { t } = useI18n();
  const close = useOnboardingWizardStore((s) => s.close);
  const personasQuery = usePersonasQuery();
  const firstPersona = personasQuery.data?.[0];
  const pipelineHref = firstPersona === undefined ? '/personas' : personaKitHref(firstPersona.id, 'pipeline');
  const items = [t('onboarding.step4Can1'), t('onboarding.step4Can2'), t('onboarding.step4Can3')];
  return (
    <>
      <PanelHeader>
        <DialogTitle className="text-2xl">{t('onboarding.step4Title')}</DialogTitle>
        <DialogDescription className="text-base leading-6">{t('onboarding.step4Body')}</DialogDescription>
      </PanelHeader>
      <ul className="grid gap-2 rounded-xl border border-line bg-card px-4 py-3 text-base text-ink">
        {items.map((item) => (
          <li key={item} className="flex items-center gap-2">
            <Check className="size-4 shrink-0 text-success" aria-hidden />
            {item}
          </li>
        ))}
      </ul>
      <p className="text-sm leading-5 text-muted-text">{t('onboarding.step4Later')}</p>
      <Link
        href={pipelineHref}
        onClick={close}
        data-testid="onboarding-pipeline-cta"
        className="text-sm font-semibold text-ink underline"
      >
        {t('onboarding.step4PipelineCta')}
      </Link>
      <WizardFooter>
        <Button asChild size="lg" className="h-12 w-full text-base">
          <Link href="/recipes" onClick={close} data-testid="onboarding-connect-agent">
            {t('onboarding.step4Cta')}
          </Link>
        </Button>
        <SkipButton labelKey="onboarding.skipLater" />
      </WizardFooter>
    </>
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
      <PanelHeader>
        <DialogTitle className="text-2xl">{t('onboarding.step5Title')}</DialogTitle>
        <DialogDescription className="text-base leading-6" role="status">
          {t('onboarding.step2Loading')}
        </DialogDescription>
      </PanelHeader>
    );
  }

  return (
    <>
      <PanelHeader>
        <DialogTitle className="text-2xl" data-testid="onboarding-finish-title">
          {t('onboarding.step5Title')}
        </DialogTitle>
        <DialogDescription className="text-base leading-6">{t('onboarding.step5Body')}</DialogDescription>
      </PanelHeader>
      <ul className="grid gap-2 text-sm">
        {hasAccount ? (
          <li className="flex items-center gap-1.5 rounded-xl bg-success-soft px-3 py-2 font-semibold text-success">
            <Check className="size-4 shrink-0" aria-hidden />
            {t('onboarding.step5AccountReady', { providers: labels.join(', ') })}
          </li>
        ) : (
          <li className="flex items-center gap-1.5 rounded-xl bg-warning-soft px-3 py-2 font-semibold text-ink-soft">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            {unknown ? t('onboarding.step5AccountUnknown') : t('onboarding.step5AccountMissing')}
          </li>
        )}
        <li className="flex items-center gap-1.5 rounded-xl bg-sunken px-3 py-2 text-ink-soft">
          <Circle className="size-4 shrink-0" aria-hidden />
          {t('onboarding.step5NextPost')}
        </li>
        <li className="flex items-center gap-1.5 rounded-xl bg-sunken px-3 py-2 text-ink-soft">
          <Circle className="size-4 shrink-0" aria-hidden />
          {t('onboarding.step5NextAgent')}
        </li>
      </ul>
      <p className="text-sm leading-5 text-muted-text">{t('onboarding.step5ApprovalNote')}</p>
      <a
        href={GITHUB_URL}
        target="_blank"
        rel="noreferrer"
        data-testid="onboarding-github-star"
        className="flex items-center gap-2 rounded-xl border border-line bg-card px-4 py-3 text-sm font-semibold text-ink underline-offset-4 hover:underline"
      >
        <Star className="size-4 shrink-0" aria-hidden />
        {t('onboarding.step5OpenSource')}
      </a>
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
      <WizardFooter>
        {hasAccount || unknown ? (
          <Button asChild size="lg" className="h-12 w-full text-base">
            <Link href={NEW_POST_HREF} onClick={close}>
              {t('onboarding.startPublishing')}
            </Link>
          </Button>
        ) : (
          <>
            <Button
              type="button"
              size="lg"
              className="h-12 w-full text-base"
              onClick={() => goTo(2)}
              data-testid="onboarding-connect-account-again"
            >
              {t('onboarding.step5ConnectAccount')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-1 h-10 w-full text-muted-text"
              onClick={close}
            >
              {t('onboarding.step5DoLater')}
            </Button>
          </>
        )}
      </WizardFooter>
    </>
  );
}
