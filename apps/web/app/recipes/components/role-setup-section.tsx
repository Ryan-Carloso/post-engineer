'use client';

import { useI18n } from '@/lib/i18n/provider';
import RoleSetupRecipes from './role-setup-recipes';
import { SectionHeader } from '@/components/ui/section-header';

export default function RoleSetupSection() {
  const { t } = useI18n();
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        size="lg"
        title={t('personaPipeline.setupRecipeTitle')}
        description={t('personaPipeline.setupRecipeSubtitle')}
      />
      <RoleSetupRecipes />
    </section>
  );
}
