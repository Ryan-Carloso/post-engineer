'use client';

import type { ReactNode } from 'react';
import { PricingContactCard } from '@/components/ui/pricing-contact';
import { useI18n } from '@/lib/i18n/provider';
import { LandingSectionHeading } from './section-heading';

export function LandingPricing(): ReactNode {
  const { t } = useI18n();
  return (
    <section id="pricing" className="scroll-mt-24 bg-linear-to-b from-sunken to-surface py-20">
      <div className="mx-auto max-w-6xl px-5">
        <LandingSectionHeading
          eyebrow={t('landing.pricingBadge')}
          title={t('landing.pricingTitle')}
          description={t('landing.pricingSubtitle')}
        />
        <div className="mx-auto mt-12 max-w-6xl">
          <PricingContactCard />
        </div>
      </div>
    </section>
  );
}
