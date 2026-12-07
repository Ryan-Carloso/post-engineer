'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { PUBLIC_PROVIDERS } from '@/lib/contracts/providers';

const COMPETITORS = [
  { label: 'Postiz', href: 'https://postiz.com/pricing' },
  { label: 'Post Bridge', href: 'https://www.post-bridge.com/pricing' },
  { label: 'Buffer', href: 'https://buffer.com/pricing' },
  { label: 'Blotato', href: 'https://www.blotato.com/pricing' },
];

export function LandingComparison(): ReactNode {
  const { t } = useI18n();
  const yes = t('landing.comparisonYes');
  const no = t('landing.comparisonNo');
  const perMonth = t('landing.comparisonPerMonth');
  const perChannel = t('landing.comparisonPerChannel');
  const rows: Array<{ label: string; values: string[] }> = [
    {
      label: t('landing.comparisonCheapest'),
      values: [
        t('landing.comparisonFree'),
        `US$ 29${perMonth}`,
        `US$ 39${perMonth}`,
        `US$ 5${perMonth}${perChannel}`,
        `US$ 29${perMonth}`,
      ],
    },
    {
      label: t('landing.comparisonNetworks'),
      values: [String(PUBLIC_PROVIDERS.length), '30+', '10', '12', '12'],
    },
    { label: t('landing.comparisonFanvue'), values: [yes, no, no, no, no] },
    { label: t('landing.comparisonTikTokX'), values: [no, yes, yes, yes, yes] },
    { label: t('landing.comparisonOpenSource'), values: ['Apache 2.0', 'AGPL-3.0', no, no, no] },
    { label: t('landing.comparisonSelfHost'), values: [yes, yes, no, no, no] },
  ];
  return (
    <section id="compare" className="scroll-mt-24 bg-card py-20">
      <div className="mx-auto max-w-6xl px-5">
        <div className="text-center">
          <span className="inline-flex rounded-full bg-brand-soft px-4 py-1.5 text-xs font-semibold tracking-wide text-destructive uppercase">
            {t('landing.comparisonBadge')}
          </span>
          <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">
            {t('landing.comparisonTitle')}
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-muted-text">
            {t('landing.comparisonSubtitle')}
          </p>
        </div>
        <p className="mt-8 text-center text-xs text-faint sm:hidden">
          {t('landing.comparisonSwipe')}
        </p>
        <div className="mt-2 overflow-x-auto rounded-3xl ring-1 ring-hairline sm:mt-10">
          <table className="w-full min-w-184 border-collapse text-left text-sm">
            <caption className="sr-only">{t('landing.comparisonTitle')}</caption>
            <thead>
              <tr className="border-b border-hairline bg-surface">
                <th scope="col" className="px-5 py-4 font-semibold text-faint">
                  {t('landing.comparisonFeature')}
                </th>
                <th scope="col" className="bg-brand-soft px-5 py-4 font-bold text-ink">
                  Post Engineer
                </th>
                {COMPETITORS.map((competitor) => (
                  <th key={competitor.label} scope="col" className="px-5 py-4 font-semibold text-ink-soft">
                    {competitor.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label} className="border-b border-hairline last:border-0">
                  <th scope="row" className="px-5 py-3.5 font-medium text-muted-text">
                    {row.label}
                  </th>
                  {row.values.map((value, index) => (
                    <td
                      key={`${row.label}-${COMPETITORS[index]?.label ?? 'post-engineer'}`}
                      className={
                        index === 0
                          ? 'bg-brand-soft px-5 py-3.5 font-semibold text-ink'
                          : 'px-5 py-3.5 text-ink-soft'
                      }
                    >
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-center text-xs text-faint">{t('landing.comparisonNote')}</p>
        <p className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center text-xs text-faint">
          <span>{t('landing.comparisonSources')}:</span>
          {COMPETITORS.map((competitor) => (
            <a
              key={competitor.href}
              href={competitor.href}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center underline underline-offset-2 transition-colors hover:text-ink"
            >
              {competitor.label}
            </a>
          ))}
        </p>
      </div>
    </section>
  );
}
