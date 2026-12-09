'use client';

import { useEffect } from 'react';
import { CircleHelp } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { logClientError } from '@/lib/client-logger';
import { useI18n } from '@/lib/i18n/provider';
import {
  markOnboardingWizardSeen,
  ONBOARDING_WIZARD_STEPS,
  readOnboardingWizardSeen,
  shouldAutoOpenOnboardingWizard,
  useOnboardingWizardStore,
} from '@/lib/onboarding-wizard';
import { createSupabaseClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { WizardAgentStep, WizardFinishStep, WizardFirstPostStep, WizardWelcomeStep } from './onboarding-steps';
import { WizardConnectStep } from './onboarding-step2';

export function OnboardingWizardButton({ testId }: { testId?: string }) {
  const { t } = useI18n();
  const open = useOnboardingWizardStore((s) => s.open);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-10 shrink-0 gap-1.5 px-3"
      onClick={open}
      aria-label={t('onboarding.reopen')}
      data-testid={testId}
    >
      <CircleHelp aria-hidden />
      <span className="hidden sm:inline">{t('onboarding.reopen')}</span>
    </Button>
  );
}

export function OnboardingWizard() {
  const isOpen = useOnboardingWizardStore((s) => s.isOpen);
  const step = useOnboardingWizardStore((s) => s.step);
  const open = useOnboardingWizardStore((s) => s.open);
  const close = useOnboardingWizardStore((s) => s.close);

  useEffect(() => {
    if (readOnboardingWizardSeen()) return;
    let cancelled = false;
    const client = createSupabaseClient();
    shouldAutoOpenOnboardingWizard(client)
      .then((show) => {
        if (cancelled || !show) return;
        open();
        return markOnboardingWizardSeen(client);
      })
      .catch((error: unknown) => {
        logClientError('[onboarding] first-visit check failed', error);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        className="flex max-h-[85dvh] max-w-md flex-col gap-4 overflow-y-auto pb-0 [&>button]:top-2 [&>button]:right-2 [&>button]:flex [&>button]:size-11 [&>button]:items-center [&>button]:justify-center [&>button]:rounded-lg [&>button]:opacity-100"
        data-testid="onboarding-wizard-dialog"
      >
        <WizardProgress step={step} />
        {step === 1 && <WizardWelcomeStep />}
        {step === 2 && <WizardConnectStep />}
        {step === 3 && <WizardFirstPostStep />}
        {step === 4 && <WizardAgentStep />}
        {step === 5 && <WizardFinishStep />}
      </DialogContent>
    </Dialog>
  );
}

function WizardProgress({ step }: { step: number }) {
  const { t } = useI18n();
  return (
    <div className="pr-12">
      <p className="text-xs font-semibold tracking-[0.14em] text-brand uppercase">
        {t('onboarding.stepOf', { step })}
      </p>
      <div className="mt-2 flex gap-1" aria-hidden>
        {Array.from({ length: ONBOARDING_WIZARD_STEPS }, (_, index) => (
          <span
            key={index}
            className={cn('h-1 flex-1 rounded-full', index < step ? 'bg-brand' : 'bg-sunken')}
          />
        ))}
      </div>
    </div>
  );
}
