'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';

export function LandingFinalCta(): ReactNode {
  const { t } = useI18n();
  return (
    <section className="px-5 py-20">
      <div className="mx-auto max-w-5xl rounded-[32px] bg-brand-soft px-6 py-14 text-center ring-1 ring-hairline">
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
          <p className="text-xs text-muted-text">{t('landing.ctaFinalNote')}</p>
        </div>
      </div>
    </section>
  );
}
