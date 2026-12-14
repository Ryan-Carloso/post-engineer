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
  ideas: 'bg-[#60a5fa]',
  script: 'bg-[#6ee7aa]',
  human_approval: 'bg-[#fbbf24]',
  generate: 'bg-[#a78bfa]',
  review: 'bg-[#38bdf8]',
  edit: 'bg-[#fb923c]',
  custom: 'bg-[#7c89ad]',
  schedule: 'bg-[#f472b6]',
};

export const PIPELINE_NODE_TINT: Record<PipelineNodeType, { border: string; glow: string; fill: string }> = {
  ideas: {
    border: 'border-[#2f4f78]',
    glow: 'shadow-[0_18px_40px_-24px_rgba(96,165,250,0.55)]',
    fill: 'bg-[#0b1b30]',
  },
  script: {
    border: 'border-[#255c46]',
    glow: 'shadow-[0_18px_40px_-24px_rgba(110,231,170,0.5)]',
    fill: 'bg-[#08201a]',
  },
  human_approval: {
    border: 'border-[#a98427]',
    glow: 'shadow-[0_0_0_1px_rgba(251,191,36,0.18),0_22px_50px_-22px_rgba(251,191,36,0.55)]',
    fill: 'bg-[#1a1405]',
  },
  generate: {
    border: 'border-[#4c3a75]',
    glow: 'shadow-[0_18px_40px_-24px_rgba(167,139,250,0.55)]',
    fill: 'bg-[#150f28]',
  },
  review: {
    border: 'border-[#2b5a72]',
    glow: 'shadow-[0_18px_40px_-24px_rgba(56,189,248,0.5)]',
    fill: 'bg-[#07202b]',
  },
  edit: {
    border: 'border-[#70411f]',
    glow: 'shadow-[0_18px_40px_-24px_rgba(251,146,60,0.5)]',
    fill: 'bg-[#221405]',
  },
  custom: {
    border: 'border-[#3a3a3a]',
    glow: 'shadow-[0_18px_40px_-24px_rgba(124,137,173,0.4)]',
    fill: 'bg-[#11141c]',
  },
  schedule: {
    border: 'border-[#6d3355]',
    glow: 'shadow-[0_18px_40px_-24px_rgba(244,114,182,0.55)]',
    fill: 'bg-[#1e0e17]',
  },
};
