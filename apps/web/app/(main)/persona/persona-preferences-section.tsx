'use client';

import { Switch } from '@/components/ui/switch';
import { usePersonaStore } from '@/lib/store';
import { useI18n } from '@/lib/i18n/provider';
import { SectionDivider } from '@/components/ui/form-field';
import { SectionHeader } from '@/components/ui/section-header';
import { Card } from '@/components/ui/card';

const PersonaAiLabelField = () => {
  const aiLabel = usePersonaStore((s) => s.aiLabel);
  const { t } = useI18n();
  return (
    <SectionHeader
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
};

const PersonaRealPersonField = () => {
  const isRealPerson = usePersonaStore((s) => s.isRealPerson);
  const { t } = useI18n();
  return (
    <SectionHeader
      title={t('personas.realPersonLabel')}
      titleAs="label"
      htmlFor="persona-real-person"
      description={t('personas.realPersonHint')}
      actions={
        <Switch
          id="persona-real-person"
          data-testid="persona-real-person"
          checked={isRealPerson}
          onCheckedChange={(checked) => usePersonaStore.getState().setIsRealPerson(checked)}
          className="mt-0.5"
        />
      }
    />
  );
};

export function PersonaPreferencesSection() {
  const { t } = useI18n();
  return (
    <section>
      <SectionDivider label={t('personas.preferencesLabel')} />
      <Card className="mt-4 space-y-5">
        <PersonaAiLabelField />
        <PersonaRealPersonField />
      </Card>
    </section>
  );
}
