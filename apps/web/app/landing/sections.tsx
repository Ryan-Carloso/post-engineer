'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight, BookOpen, ChartBar, Link2, Send, ShieldCheck, User, Users, Workflow } from 'lucide-react';
import { PricingContactCard } from '@/components/ui/pricing-contact';
import { ProviderBrandIcon, PROVIDER_BRANDS } from '@/components/provider-brand-icon';
import { useI18n } from '@/lib/i18n/provider';
import { whatsappUrl } from '@/lib/public-links';
import { PUBLIC_PROVIDERS } from '@/lib/contracts/providers';
import { PUBLIC_FEATURES, type PublicFeature } from '@/lib/contracts/public-features';
import { LandingComparison } from './comparison';
import { LandingFaq } from './faq';

const HOW_STEPS = [
  { title: 'how1Title', hint: 'how1Hint', icon: <User className="size-5 text-muted-text" /> },
  { title: 'how2Title', hint: 'how2Hint', icon: <Link2 className="size-5 text-muted-text" /> },
  { title: 'how3Title', hint: 'how3Hint', icon: <Send className="size-5 text-muted-text" /> },
] as const;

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

function LandingPlatforms(): ReactNode {
  const { t } = useI18n();
  return (
    <section className="border-y border-hairline bg-card py-10">
      <p className="text-center text-xs font-semibold tracking-[0.2em] text-faint uppercase">
        {t('landing.platformsTitle')}
      </p>
      <div className="mx-auto mt-6 flex max-w-5xl flex-wrap items-center justify-center gap-2.5 px-5">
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
      <p className="mx-auto mt-5 max-w-xl px-5 text-center text-sm text-muted-text">
        {t('landing.platformsNote')}{' '}
        <a
          href={whatsappUrl()}
          target="_blank"
          rel="noreferrer"
          className="font-semibold text-ink underline"
        >
          {t('landing.metaNote')}
        </a>
      </p>
    </section>
  );
}

function LandingHowItWorks(): ReactNode {
  const { t } = useI18n();
  return (
    <section id="how" className="scroll-mt-24 bg-linear-to-b from-sunken to-surface py-20">
      <div className="mx-auto max-w-6xl px-5">
        <div className="text-center">
          <span className="inline-flex rounded-full bg-brand-soft px-4 py-1.5 text-xs font-semibold tracking-wide text-destructive uppercase">
            {t('landing.howBadge')}
          </span>
          <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">
            {t('landing.howTitle')}
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-muted-text">{t('landing.howSubtitle')}</p>
        </div>
        <div className="mt-12 grid gap-6 sm:grid-cols-3">
          {HOW_STEPS.map((step, index) => (
            <div
              key={step.title}
              className="rounded-3xl bg-card p-7 shadow-[0_4px_20px_rgba(20,32,51,0.05)] ring-1 ring-hairline"
            >
              <div className="flex items-start justify-between">
                <span className="flex size-10 items-center justify-center rounded-full bg-destructive-soft text-lg font-bold text-destructive">
                  {index + 1}
                </span>
                <span className="flex size-10 items-center justify-center rounded-xl bg-sunken">
                  {step.icon}
                </span>
              </div>
              <h3 className="mt-5 text-lg font-bold text-ink">{t(`landing.${step.title}`)}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-text">
                {t(`landing.${step.hint}`)}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function LandingDifferentiators(): ReactNode {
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

function LandingPricing(): ReactNode {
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

function LandingFinalCta(): ReactNode {
  const { t } = useI18n();
  return (
    <section className="px-5 pb-20">
      <div className="mx-auto max-w-5xl rounded-[32px] bg-linear-to-b from-brand-soft to-[#ffeceb] px-6 py-14 text-center">
        <h2 className="text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">
          {t('landing.ctaFinalTitle')}
        </h2>
        <p className="mx-auto mt-3 max-w-xl text-muted-text">{t('landing.ctaFinalSubtitle')}</p>
        <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link
            href="/login"
            className="inline-flex items-center justify-center gap-2 rounded-2xl bg-brand px-7 py-3.5 text-sm font-semibold text-white shadow-[0_10px_24px_rgba(255,84,76,0.3)] transition-colors hover:bg-brand-hover"
          >
            {t('landing.heroCta')}
            <ArrowRight className="size-4" />
          </Link>
          <p className="text-xs text-faint">{t('landing.ctaFinalNote')}</p>
        </div>
      </div>
    </section>
  );
}
