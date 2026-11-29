'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight, CalendarDays, Check, ShieldCheck } from 'lucide-react';
import AppLogo from '@/components/ui/app-logo';
import { ProviderIcon } from '@/components/provider-icon';
import { useI18n } from '@/lib/i18n/provider';
import type { SocialProvider } from '@/lib/contracts/providers';

const CHECKS = ['check1', 'check2', 'check3'] as const;

const PERSONA_SAMPLES: Array<{
  name: string;
  tone: string;
  networks: readonly SocialProvider[];
}> = [
  { name: 'Luna', tone: 'bg-brand', networks: ['instagram', 'fanvue'] },
  { name: 'Atlas', tone: 'bg-[#6366f1]', networks: ['youtube', 'threads'] },
  { name: 'Nina', tone: 'bg-[#10b981]', networks: ['instagram', 'bluesky'] },
];

const POST_SAMPLES: Array<{ persona: string; network: string; pending: boolean }> = [
  { persona: 'Luna', network: 'Instagram', pending: true },
  { persona: 'Atlas', network: 'YouTube', pending: false },
];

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

function PersonaMockup(): ReactNode {
  const { t } = useI18n();
  return (
    <div className="relative mx-auto hidden w-full max-w-lg lg:block">
      <div className="absolute -top-12 -left-4 z-10 rounded-2xl bg-card px-4 py-3 shadow-[0_12px_32px_rgba(20,32,51,0.12)] ring-1 ring-hairline">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="size-5 text-[#6366f1]" />
          <div>
            <p className="text-sm font-bold text-ink">{t('landing.mockPending')}</p>
            <p className="text-[11px] text-faint">{t('landing.mockApprovalHint')}</p>
          </div>
        </div>
      </div>

      <div className="rounded-3xl bg-card p-5 shadow-[0_24px_64px_rgba(20,32,51,0.12)] ring-1 ring-hairline">
        <div className="flex items-center gap-2">
          <AppLogo size={28} className="rounded-lg" />
          <span className="text-sm font-bold text-ink">PostEngineer</span>
        </div>

        <p className="mt-4 text-xs font-semibold text-ink">{t('landing.mockPersonas')}</p>
        <div className="mt-2 space-y-2">
          {PERSONA_SAMPLES.map((persona) => (
            <div
              key={persona.name}
              className="flex items-center justify-between rounded-xl bg-surface px-3 py-2.5 ring-1 ring-hairline"
            >
              <div className="flex items-center gap-2">
                <span
                  className={`flex size-7 items-center justify-center rounded-full text-[11px] font-bold text-white ${persona.tone}`}
                >
                  {persona.name.slice(0, 1)}
                </span>
                <p className="text-xs font-semibold text-ink">{persona.name}</p>
              </div>
              <div className="flex items-center gap-1.5">
                {persona.networks.map((provider) => (
                  <ProviderIcon key={provider} provider={provider} />
                ))}
              </div>
            </div>
          ))}
        </div>

        <p className="mt-4 text-xs font-semibold text-ink">{t('landing.mockUpcoming')}</p>
        <div className="mt-2 space-y-2">
          {POST_SAMPLES.map((post) => (
            <div
              key={post.persona}
              className="flex items-center gap-2.5 rounded-xl bg-surface px-3 py-2.5 ring-1 ring-hairline"
            >
              <span className="size-8 shrink-0 rounded-lg bg-linear-to-br from-ink to-[#3b4a66]" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-ink">{post.persona}</p>
                <p className="text-[10px] text-faint">{post.network}</p>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ${
                  post.pending ? 'bg-[#fef3c7] text-[#b45309]' : 'bg-[#ecfdf5] text-[#10b981]'
                }`}
              >
                {post.pending ? t('landing.mockPending') : t('landing.mockScheduled')}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="absolute -right-2 -bottom-5 z-10 flex items-center gap-2.5 rounded-2xl bg-card px-4 py-3 shadow-[0_12px_32px_rgba(20,32,51,0.14)] ring-1 ring-hairline">
        <span className="flex size-9 items-center justify-center rounded-full bg-[#ecfdf5]">
          <CalendarDays className="size-4 text-[#10b981]" />
        </span>
        <div>
          <p className="text-xs font-bold text-ink">{t('landing.mockScheduled')}</p>
          <p className="text-[11px] text-faint">{t('landing.mockScheduleHint')}</p>
        </div>
      </div>
    </div>
  );
}
