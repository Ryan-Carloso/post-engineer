export const PIPELINE_ITEM_STATUSES = ['ready', 'claimed', 'done', 'failed'] as const;

export type PipelineItemStatus = (typeof PIPELINE_ITEM_STATUSES)[number];
