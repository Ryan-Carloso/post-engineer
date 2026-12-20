'use client';

import MyPromptsSection from '@/app/recipes/components/my-prompts-section';
import { PageHeader } from '@/components/ui/page-header';
import { useI18n } from '@/lib/i18n/provider';
import { ComposeIcon } from '@/lib/ui';

export default function PromptsPage() {
  const { t } = useI18n();
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <PageHeader
        variant="dark"
        icon={<ComposeIcon />}
        title={t('userPrompts.stepTitle')}
        description={t('userPrompts.stepHint')}
      />
      <MyPromptsSection />
    </div>
  );
}
