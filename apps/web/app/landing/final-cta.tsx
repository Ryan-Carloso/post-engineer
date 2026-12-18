'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { LandingSectionHeading } from './section-heading';

export function LandingFinalCta(): ReactNode {
  const { t } = useI18n();
  return (
    <section className="px-5 py-20">
      <div className="mx-auto max-w-5xl rounded-[32px] bg-brand-soft px-6 py-14 text-center ring-1 ring-hairline">
        <LandingSectionHeading
          title={t('landing.ctaFinalTitle')}
          description={t('landing.ctaFinalSubtitle')}
        />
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
