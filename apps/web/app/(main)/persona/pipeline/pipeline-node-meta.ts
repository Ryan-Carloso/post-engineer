import type { PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import type { TranslationKey } from '@/lib/i18n';

export const PIPELINE_NODE_LABEL: Record<PipelineNodeType, TranslationKey> = {
  ideas: 'personaPipeline.nodeIdeas',
  script: 'personaPipeline.nodeScript',
  generate: 'personaPipeline.nodeGenerate',
  review: 'personaPipeline.nodeReview',
  edit: 'personaPipeline.nodeEdit',
  custom: 'personaPipeline.nodeCustom',
  schedule: 'personaPipeline.nodeSchedule',
};

export const PIPELINE_NODE_STRIPE: Record<PipelineNodeType, string> = {
  ideas: 'bg-pipeline-ideas',
  script: 'bg-pipeline-script',
  generate: 'bg-pipeline-generate',
  review: 'bg-pipeline-review',
  edit: 'bg-pipeline-edit',
  custom: 'bg-pipeline-custom',
  schedule: 'bg-pipeline-schedule',
};

export const PIPELINE_NODE_TINT: Record<PipelineNodeType, { border: string; fill: string }> = {
  ideas: {
    border: 'border-pipeline-ideas/45',
    fill: 'bg-pipeline-ideas/10',
  },
  script: {
    border: 'border-pipeline-script/45',
    fill: 'bg-pipeline-script/10',
  },
  generate: {
    border: 'border-pipeline-generate/45',
    fill: 'bg-pipeline-generate/10',
  },
  review: {
    border: 'border-pipeline-review/45',
    fill: 'bg-pipeline-review/10',
  },
  edit: {
    border: 'border-pipeline-edit/55',
    fill: 'bg-pipeline-edit/10',
  },
  custom: {
    border: 'border-pipeline-custom/45',
    fill: 'bg-pipeline-custom/10',
  },
  schedule: {
    border: 'border-pipeline-schedule/45',
    fill: 'bg-pipeline-schedule/10',
  },
};

export const PIPELINE_NODE_COLOR: Record<PipelineNodeType, string> = {
  ideas: 'var(--pipeline-ideas)',
  script: 'var(--pipeline-script)',
  generate: 'var(--pipeline-generate)',
  review: 'var(--pipeline-review)',
  edit: 'var(--pipeline-edit)',
  custom: 'var(--pipeline-custom)',
  schedule: 'var(--pipeline-schedule)',
};
