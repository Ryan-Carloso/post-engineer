'use client';

import { useI18n } from '@/lib/i18n/provider';
import RoleSetupRecipes from './role-setup-recipes';

export default function RoleSetupSection() {
  const { t } = useI18n();
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-bold tracking-tight text-ink">{t('personaPipeline.setupRecipeTitle')}</h2>
        <p className="mt-1 text-sm leading-relaxed text-ink-soft">{t('personaPipeline.setupRecipeSubtitle')}</p>
      </div>
      <RoleSetupRecipes />
    </section>
  );
}
