'use client';

import type { ReactNode } from 'react';
import { BookOpen, ChartBar, ShieldCheck, Users, Workflow } from 'lucide-react';
import { ProviderBrandIcon, PROVIDER_BRANDS } from '@/components/provider-brand-icon';
import { useI18n } from '@/lib/i18n/provider';
import { whatsappUrl } from '@/lib/public-links';
import { PUBLIC_PROVIDERS } from '@/lib/contracts/providers';
import { PUBLIC_FEATURES, type PublicFeature } from '@/lib/contracts/public-features';
import { LandingComparison } from './comparison';
import { LandingFaq } from './faq';
import { LandingFinalCta } from './final-cta';
import { LandingHowItWorks } from './how-it-works';
import { LandingPricing } from './pricing-section';

const FEATURE_ICONS: Record<PublicFeature, ReactNode> = {
  personas: <Users className="size-5 text-[#6366f1]" />,
  'persona-bible': <BookOpen className="size-5 text-[#6366f1]" />,
  'video-pipeline': <Workflow className="size-5 text-[#6366f1]" />,
  approval: <ShieldCheck className="size-5 text-[#6366f1]" />,
  metrics: <ChartBar className="size-5 text-[#6366f1]" />,
};

const FEATURE_KEYS = {
  personas: { title: 'featurePersonas', hint: 'featurePersonasHint' },
  'persona-bible': { title: 'featureBible', hint: 'featureBibleHint' },
  'video-pipeline': { title: 'featurePipeline', hint: 'featurePipelineHint' },
  approval: { title: 'featureApproval', hint: 'featureApprovalHint' },
  metrics: { title: 'featureMetrics', hint: 'featureMetricsHint' },
} as const satisfies Record<PublicFeature, { title: string; hint: string }>;

const DIFFERENTIATORS = PUBLIC_FEATURES.map((feature) => ({
  feature,
  ...FEATURE_KEYS[feature],
  icon: FEATURE_ICONS[feature],
}));

export function LandingSections(): ReactNode {
  return (
    <>
      <LandingPlatforms />
      <LandingHowItWorks />
      <LandingDifferentiators />
      <LandingComparison />
      <LandingPricing />
      <LandingFaq />
      <LandingFinalCta />
    </>
  );
}

export function LandingPlatforms(): ReactNode {
  const { t } = useI18n();
  return (
    <section className="border-y border-hairline bg-card py-10">
      <p className="text-center text-xs font-semibold tracking-[0.2em] text-faint uppercase">
        {t('landing.platformsTitle')}
      </p>
      <div className="mx-auto mt-6 grid max-w-3xl grid-cols-2 gap-2.5 px-5 sm:grid-cols-4">
        {PUBLIC_PROVIDERS.map((provider) => (
          <span
            key={provider}
            className="flex items-center gap-2 rounded-2xl bg-surface py-1.5 pr-3.5 pl-1.5 ring-1 ring-hairline"
          >
            <ProviderBrandIcon provider={provider} />
            <span className="text-sm font-semibold text-ink-soft">
              {t(PROVIDER_BRANDS[provider].labelKey)}
            </span>
          </span>
        ))}
      </div>
      <p className="mx-auto mt-5 max-w-xl px-5 text-center text-sm text-balance text-muted-text">
        <a
          href={whatsappUrl()}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-4 transition-colors hover:text-ink"
        >
          {t('landing.metaNote')}
        </a>
      </p>
    </section>
  );
}

export function LandingDifferentiators(): ReactNode {
  const { t } = useI18n();
  return (
    <section id="features" className="scroll-mt-24 bg-card py-16">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 sm:grid-cols-3">
        {DIFFERENTIATORS.map((feature) => (
          <div key={feature.feature} className="flex gap-4">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#eef2ff]">
              {feature.icon}
            </span>
            <div>
              <h3 className="font-bold text-ink">{t(`landing.${feature.title}`)}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-text">
                {t(`landing.${feature.hint}`)}
              </p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
