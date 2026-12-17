'use client';

import { useI18n } from '@/lib/i18n/provider';

export default function WhyMcpSection() {
  const { t } = useI18n();
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-bold tracking-tight text-ink">{t('recipes.whyMcpTitle')}</h2>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <li className="rounded-2xl border border-hairline bg-card p-5">
          <p className="text-base font-bold text-ink">{t('recipes.whyMcpRoutinesTitle')}</p>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{t('recipes.whyMcpRoutinesBody')}</p>
        </li>
        <li className="rounded-2xl border border-hairline bg-card p-5">
          <p className="text-base font-bold text-ink">{t('recipes.whyMcpAutomationTitle')}</p>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{t('recipes.whyMcpAutomationBody')}</p>
        </li>
      </ul>
    </section>
  );
}
