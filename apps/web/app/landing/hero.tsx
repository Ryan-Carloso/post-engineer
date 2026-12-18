'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { PersonaMockup } from './persona-mockup';

const CHECKS = ['check1', 'check2', 'check3'] as const;

export function LandingHero(): ReactNode {
  const { t } = useI18n();
  return (
    <section className="relative overflow-hidden bg-linear-to-b from-card to-surface">
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-16 lg:grid-cols-2 lg:py-24">
        <div>
          <span className="inline-flex rounded-full bg-brand-soft px-4 py-1.5 text-xs font-semibold text-destructive">
            {t('landing.badge')}
          </span>
          <h1 className="leading-1.1 mt-5 text-4xl font-extrabold tracking-tight text-ink sm:text-5xl">
            {t('landing.title')}
          </h1>
          <p className="mt-5 max-w-lg text-lg leading-relaxed text-muted-text">
            {t('landing.subtitle')}
          </p>
          <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2">
            {CHECKS.map((check) => (
              <li key={check} className="flex items-center gap-1.5 text-sm font-medium text-ink-soft">
                <span className="flex size-4 items-center justify-center rounded-full bg-[#10b981]">
                  <Check className="size-3 text-white" strokeWidth={3} />
                </span>
                {t(`landing.${check}`)}
              </li>
            ))}
          </ul>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/login"
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-brand px-7 py-3.5 text-sm font-semibold text-white shadow-[0_10px_24px_rgba(255,84,76,0.3)] transition-colors hover:bg-brand-hover"
            >
              {t('landing.heroCta')}
              <ArrowRight className="size-4" />
            </Link>
          </div>
          <p className="mt-4 text-xs text-faint">{t('landing.noCard')}</p>
        </div>
        <PersonaMockup />
      </div>
    </section>
  );
}

