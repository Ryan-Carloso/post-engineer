'use client';

import { useI18n } from '@/lib/i18n/provider';
import { SparklesIcon } from '@/lib/ui';
import { SelectField } from '@/components/ui/select';
import { usePersonaStore } from '@/lib/store';
import { PIPELINE_TEMPLATE_SLUGS, type PipelineTemplateSlug } from '@/lib/contracts/persona-pipeline-templates';
import type { TranslationKey } from '@/lib/i18n';

const TEMPLATE_NAME_KEYS: Record<PipelineTemplateSlug, TranslationKey> = {
  default: 'personaPipeline.templateNameDefault',
  auto: 'personaPipeline.templateNameAuto',
  'review-first': 'personaPipeline.templateNameReviewFirst',
};

const TEMPLATE_DESC_KEYS: Record<PipelineTemplateSlug, TranslationKey> = {
  default: 'personaPipeline.templateDescDefault',
  auto: 'personaPipeline.templateDescAuto',
  'review-first': 'personaPipeline.templateDescReviewFirst',
};

export const PersonaPipelineTemplateField = () => {
  const { t } = useI18n();
  const pipelineTemplate = usePersonaStore((s) => s.pipelineTemplate);
  const setPipelineTemplate = usePersonaStore((s) => s.setPipelineTemplate);
  return (
    <section className="space-y-4 rounded-2xl border border-line bg-card p-5 shadow-sm sm:p-6">
      <div>
        <label htmlFor="persona-pipeline-template" className="text-md block font-medium text-ink">
          {t('personaPipeline.templateLabel')}
        </label>
        <p className="mt-1 text-xs leading-5 text-muted-text">{t('personaPipeline.templateHint')}</p>
      </div>
      <div data-error-field="pipelineTemplate">
        <SelectField
          id="persona-pipeline-template"
          data-testid="persona-pipeline-template"
          aria-label={t('personaPipeline.templateLabel')}
          value={pipelineTemplate}
          onValueChange={(value) => {
            const slug = PIPELINE_TEMPLATE_SLUGS.find((candidate) => candidate === value);
            if (slug !== undefined) setPipelineTemplate(slug);
          }}
          options={PIPELINE_TEMPLATE_SLUGS.map((slug) => ({
            value: slug,
            label: `${t(TEMPLATE_NAME_KEYS[slug])} — ${t(TEMPLATE_DESC_KEYS[slug])}`,
          }))}
        />
      </div>
    </section>
  );
};

export const PersonaHeader = ({ editing }: { editing: boolean }) => {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-on-ink">
        <SparklesIcon />
      </span>
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-ink">
          {t(editing ? 'personas.editTitle' : 'persona.title')}
        </h1>
        <p className="text-sm text-muted-text">{t(editing ? 'personas.editSubtitle' : 'persona.subtitle')}</p>
      </div>
    </div>
  );
};
