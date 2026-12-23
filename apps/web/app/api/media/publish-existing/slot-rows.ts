import { buildLegacyPromptRef } from '@/lib/contracts/prompt-ref';
import type { ScheduleMode } from '@/lib/contracts/schedule';
import type { DistributedSlot } from '@/lib/schedule/slot-distribution';

export interface SlotRowInput {
  slots: DistributedSlot[];
  title: string;
  description: string;
  scheduleId: string;
  userId: string;
  promptVersionId?: string;
  promptRef?: string;
  firstComment: string | null;
  youtubeTags: readonly string[] | undefined;
  youtubePrivacy: string | undefined;
  thumbnailUploadId: string | undefined;
  scriptId?: string | undefined;
  experimentAssignmentId?: string;
  scheduleMode: ScheduleMode;
}

export function buildSlotRows(input: SlotRowInput) {
  return input.slots.map((slot, index) => ({
    schedule_id: input.scheduleId,
    user_id: input.userId,
    slot_at: slot.slotAtISO,
    status: 'pending',
    title: input.title,
    description: input.description,
    prompt_version_id: input.promptVersionId ?? null,
    prompt_ref: input.promptRef ?? (input.promptVersionId === undefined ? null : buildLegacyPromptRef(input.promptVersionId)),
    first_comment: input.firstComment,
    youtube_tags: input.youtubeTags !== undefined && input.youtubeTags.length > 0 ? [...input.youtubeTags] : null,
    youtube_privacy: input.youtubePrivacy ?? null,
    thumbnail_upload_id: input.thumbnailUploadId ?? null,
    script_id: input.scriptId ?? null,
    experiment_assignment_id: index === 0 ? input.experimentAssignmentId ?? null : null,
    schedule_mode: input.scheduleMode,
  }));
}
