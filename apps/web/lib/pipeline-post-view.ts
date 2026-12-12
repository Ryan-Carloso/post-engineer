import type { PipelinePost } from '@/lib/pipeline-posts';
import { isPipelineStatus } from '@/lib/pipeline-contract';
import type { emptyPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';

export interface StoredPost {
  id: string;
  title: string | null;
  description: string | null;
  youtube_tags: string[] | null;
  youtube_privacy: string | null;
  pipeline_status: string | null;
  pipeline_error: string | null;
  script: string | null;
  rejected_reason: string | null;
  slot_at: string;
  status: string;
  schedule_id: string;
  created_by_api_key_id: string | null;
  updated_by_api_key_id: string | null;
  media_kind: string | null;
  media_ref: string | null;
  media_content_type: string | null;
  thumbnail_upload_id: string | null;
}

export const PIPELINE_PREVIEW_STATUSES = new Set(['pending', 'ready', 'awaiting_approval']);

export const POST_COLUMNS =
  'id, title, description, pipeline_status, pipeline_error, script, rejected_reason, slot_at, status, schedule_id, created_by_api_key_id, updated_by_api_key_id, media_kind, media_ref, media_content_type, thumbnail_upload_id, youtube_tags, youtube_privacy';

export function accountsProviders(accounts: ReturnType<typeof emptyPersonaDefaultAccounts>): string[] {
  return Object.entries(accounts).flatMap(([provider, ids]) => (ids.length > 0 ? [provider] : []));
}

export function toPost(
  row: StoredPost,
  personaId: string | null,
  personaName: string | null,
  providers: string[],
  keyName: string | null,
  movedByKeyName: string | null,
  mediaUrl: string | null,
  thumbnailUrl: string | null,
): PipelinePost {
  const status = isPipelineStatus(row.pipeline_status) ? row.pipeline_status : 'prompt';
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? null,
    pipelineStatus: status,
    pipelineError: row.pipeline_error,
    script: row.script,
    rejectedReason: row.rejected_reason,
    slotAt: row.slot_at,
    status: row.status,
    personaId,
    personaName,
    providers,
    createdByKeyId: row.created_by_api_key_id,
    createdByKeyName: keyName,
    lastMovedByKeyName: movedByKeyName,
    mediaKind: row.media_kind,
    mediaRef: row.media_ref,
    mediaUrl,
    thumbnailUploadId: row.thumbnail_upload_id,
    thumbnailUrl,
  };
}
