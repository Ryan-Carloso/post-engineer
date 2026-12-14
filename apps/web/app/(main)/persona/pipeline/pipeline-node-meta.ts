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
  script: 'bg-[#34d399]',
  human_approval: 'bg-[#eab308]',
  generate: 'bg-[#a78bfa]',
  review: 'bg-[#22d3ee]',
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
    border: 'border-[rgba(52,211,153,0.45)]',
    glow: 'shadow-[0_18px_40px_-24px_rgba(52,211,153,0.22)]',
    fill: 'bg-[#08201a]',
  },
  human_approval: {
    border: 'border-[rgba(234,179,8,0.45)]',
    glow: 'shadow-[0_0_0_1px_rgba(234,179,8,0.08),0_14px_36px_-20px_rgba(234,179,8,0.18)]',
    fill: 'bg-[linear-gradient(180deg,rgba(58,44,10,0.72),#120e05_70%)]',
  },
  generate: {
    border: 'border-[#4c3a75]',
    glow: 'shadow-[0_18px_40px_-24px_rgba(167,139,250,0.55)]',
    fill: 'bg-[#150f28]',
  },
  review: {
    border: 'border-[rgba(34,211,238,0.45)]',
    glow: 'shadow-[0_18px_40px_-24px_rgba(34,211,238,0.22)]',
    fill: 'bg-[#07202b]',
  },
  edit: {
    border: 'border-[rgba(251,146,60,0.6)]',
    glow: 'shadow-[0_18px_40px_-24px_rgba(251,146,60,0.25)]',
    fill: 'bg-[#2a1608]',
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

export const PIPELINE_NODE_HEX: Record<PipelineNodeType, string> = {
  ideas: '#60a5fa',
  script: '#34d399',
  human_approval: '#eab308',
  generate: '#a78bfa',
  review: '#22d3ee',
  edit: '#fb923c',
  custom: '#7c89ad',
  schedule: '#f472b6',
};
