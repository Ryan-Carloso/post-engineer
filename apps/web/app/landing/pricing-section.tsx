'use client';

import type { ReactNode } from 'react';
import { PricingContactCard } from '@/components/ui/pricing-contact';
import { useI18n } from '@/lib/i18n/provider';

export function LandingPricing(): ReactNode {
  const { t } = useI18n();
  return (
    <section id="pricing" className="scroll-mt-24 bg-linear-to-b from-sunken to-surface py-20">
      <div className="mx-auto max-w-6xl px-5">
        <div className="text-center">
          <span className="inline-flex rounded-full bg-brand-soft px-4 py-1.5 text-xs font-semibold tracking-wide text-destructive uppercase">
            {t('landing.pricingBadge')}
          </span>
          <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">
            {t('landing.pricingTitle')}
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-muted-text">{t('landing.pricingSubtitle')}</p>
        </div>
        <div className="mx-auto mt-12 max-w-6xl">
          <PricingContactCard />
        </div>
      </div>
    </section>
  );
}
