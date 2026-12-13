import type { PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import type { TranslationKey } from '@/lib/i18n';

export const PIPELINE_NODE_LABEL: Record<PipelineNodeType, TranslationKey> = {
  ideas: 'personaPipeline.nodeIdeas',
  script: 'personaPipeline.nodeScript',
  human_approval: 'personaPipeline.nodeHumanApproval',
  generate: 'personaPipeline.nodeGenerate',
  review: 'personaPipeline.nodeReview',
  edit: 'personaPipeline.nodeEdit',
  custom: 'personaPipeline.nodeCustom',
  schedule: 'personaPipeline.nodeSchedule',
};

export const PIPELINE_NODE_STRIPE: Record<PipelineNodeType, string> = {
  ideas: 'bg-event-purple',
  script: 'bg-event-blue',
  human_approval: 'bg-event-yellow',
  generate: 'bg-event-red',
  review: 'bg-event-gray',
  edit: 'bg-event-orange',
  custom: 'bg-event-purple',
  schedule: 'bg-event-green',
};
