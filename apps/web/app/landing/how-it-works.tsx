'use client';

import type { ReactNode } from 'react';
import { Link2, Send, User } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { LandingSectionHeading } from './section-heading';

const HOW_STEPS = [
  { title: 'how1Title', hint: 'how1Hint', icon: <User className="size-5 text-muted-text" /> },
  { title: 'how2Title', hint: 'how2Hint', icon: <Link2 className="size-5 text-muted-text" /> },
  { title: 'how3Title', hint: 'how3Hint', icon: <Send className="size-5 text-muted-text" /> },
] as const;

export function LandingHowItWorks(): ReactNode {
  const { t } = useI18n();
  return (
    <section id="how" className="scroll-mt-24 bg-surface py-20">
      <div className="mx-auto max-w-6xl px-5">
        <LandingSectionHeading
          eyebrow={t('landing.howBadge')}
          title={t('landing.howTitle')}
          description={t('landing.howSubtitle')}
        />
        <div className="-mx-5 mt-12 flex snap-x snap-mandatory scrollbar-none gap-2 overflow-x-auto px-16 pb-6 sm:mx-0 sm:grid sm:grid-cols-3 sm:gap-6 sm:overflow-visible sm:px-0 sm:pb-0">
          {HOW_STEPS.map((step, index) => (
            <div
              key={step.title}
              className="w-full shrink-0 snap-center rounded-3xl bg-card p-7 shadow-[0_4px_20px_rgba(20,32,51,0.05)] ring-1 ring-hairline max-sm:motion-carousel-item"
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
