'use client';

import type { ReactNode } from 'react';
import { Link2, Send, User } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';

const HOW_STEPS = [
  { title: 'how1Title', hint: 'how1Hint', icon: <User className="size-5 text-muted-text" /> },
  { title: 'how2Title', hint: 'how2Hint', icon: <Link2 className="size-5 text-muted-text" /> },
  { title: 'how3Title', hint: 'how3Hint', icon: <Send className="size-5 text-muted-text" /> },
] as const;

export function LandingHowItWorks(): ReactNode {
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
