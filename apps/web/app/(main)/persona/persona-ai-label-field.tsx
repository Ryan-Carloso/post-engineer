'use client';

import { Switch } from '@/components/ui/switch';
import { usePersonaStore } from '@/lib/store';
import { useI18n } from '@/lib/i18n/provider';
import { SectionHeader } from '@/components/ui/section-header';

export function PersonaAiLabelField({ className }: { className?: string }) {
  const aiLabel = usePersonaStore((s) => s.aiLabel);
  const { t } = useI18n();
  return (
    <SectionHeader
      className={className}
      title={t('personas.aiLabelLabel')}
      titleAs="label"
      htmlFor="persona-ai-label"
      description={t('personas.aiLabelHint')}
      actions={
        <Switch
          id="persona-ai-label"
          data-testid="persona-ai-label"
          checked={aiLabel}
          onCheckedChange={(checked) => usePersonaStore.getState().setAiLabel(checked)}
          className="mt-0.5"
        />
      }
    />
  );
}
