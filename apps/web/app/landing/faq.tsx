'use client';

import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { LANDING_FAQ_ENTRIES } from './faq-entries';

export function LandingFaq(): ReactNode {
  const { t } = useI18n();
  return (
    <section id="faq" className="scroll-mt-24 bg-card py-20">
      <div className="mx-auto max-w-3xl px-5">
        <h2 className="text-center text-3xl font-extrabold tracking-tight text-ink">
          {t('landing.faqTitle')}
        </h2>
        <div className="mt-10 space-y-3">
          {LANDING_FAQ_ENTRIES.map((entry) => (
            <details
              key={entry.question}
              className="group rounded-2xl border border-hairline bg-surface px-5 py-4 [&_summary::-webkit-details-marker]:hidden"
            >
              <summary className="flex cursor-pointer items-center justify-between gap-4 text-sm font-semibold text-ink">
                {t(`landing.${entry.question}`)}
                <ChevronDown className="size-4 shrink-0 text-faint transition-transform group-open:rotate-180" />
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-muted-text">
                {t(`landing.${entry.answer}`)}
              </p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
