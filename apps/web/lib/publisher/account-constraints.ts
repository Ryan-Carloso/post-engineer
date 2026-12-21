import type { SupabaseClient } from '@supabase/supabase-js';

import { isSocialProvider, mediaKindForContentType, type MediaKind } from '@/lib/contracts/providers';
import { PublishPlanError } from '@/lib/publisher/plan';
import { wordpressMediaIssue } from '@/lib/wordpress';
import { isUuid } from '@/lib/schedule-slot-id';

export interface MediaConstraintFacts {
  kind: MediaKind;
  contentType: string;
  sizeBytes: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

const UNKNOWN_MEDIA_TYPE_ERROR = 'media: WordPress account limits require a known media type';

function mediaConstraintFactsOf(contentType: string | null, sizeBytes: number): MediaConstraintFacts | null {
  if (contentType === null || contentType === '') return null;
  const kind = mediaKindForContentType(contentType);
  if (kind === null) return null;
  return { kind, contentType, sizeBytes };
}

function assertAccountRowMedia(row: unknown, media: MediaConstraintFacts): string | null {
  const record = row as { provider_account_id?: unknown; account_metadata?: unknown };
  if (typeof record.provider_account_id !== 'string') return null;
  const metadata = isRecord(record.account_metadata) ? record.account_metadata : null;
  const issue = wordpressMediaIssue({
    kind: media.kind,
    contentType: media.contentType,
    sizeBytes: media.sizeBytes,
    accountMetadata: metadata,
  });
  if (issue !== null) throw new PublishPlanError(issue);
  return record.provider_account_id;
}

export async function assertWordpressAccountConstraints(
  supabase: SupabaseClient,
  userId: string,
  provider: string,
  accountIds: readonly string[],
  media: MediaConstraintFacts | null,
): Promise<void> {
  if (provider !== 'wordpress') return;
  const ids = [...new Set(accountIds.map((id) => id.trim()).filter((id) => id !== ''))];
  if (ids.length === 0) return;
  if (media === null) {
    throw new PublishPlanError(UNKNOWN_MEDIA_TYPE_ERROR);
  }
  const ownerUserId = userId.trim();
  if (ownerUserId === '') {
    throw new PublishPlanError('media: WordPress account limits require an owner user id');
  }
  const { data, error } = await supabase
    .from('social_accounts')
    .select('provider_account_id, account_metadata')
    .eq('user_id', ownerUserId)
    .eq('provider', 'wordpress')
    .in('provider_account_id', ids);
  if (error) {
    throw new Error(`Failed to load WordPress account limits: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (data === null) {
    throw new PublishPlanError('media: WordPress account limits could not be resolved for every account');
  }
  const matched = new Set<string>();
  for (const row of data) {
    const accountId = assertAccountRowMedia(row, media);
    if (accountId !== null) matched.add(accountId);
  }
  if (ids.some((id) => !matched.has(id))) {
    throw new PublishPlanError('media: WordPress account limits could not be resolved for every account');
  }
}

export type UploadMediaFactsResult =
  | { status: 'ok'; facts: MediaConstraintFacts }
  | { status: 'missing' }
  | { status: 'unsupported' };

export async function loadUploadMediaConstraintFactsResult(
  supabase: SupabaseClient,
  userId: string,
  uploadId: string,
): Promise<UploadMediaFactsResult> {
  if (!isUuid(uploadId)) return { status: 'missing' };
  const { data, error } = await supabase
    .from('video_uploads')
    .select('detected_content_type, declared_content_type, size_bytes')
    .eq('id', uploadId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to load upload media facts: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!data) return { status: 'missing' };
  const row = data as {
    detected_content_type?: unknown;
    declared_content_type?: unknown;
    size_bytes?: unknown;
  };
  const contentType = nonEmptyString(row.detected_content_type) ?? nonEmptyString(row.declared_content_type);
  const facts = mediaConstraintFactsOf(
    contentType,
    typeof row.size_bytes === 'number' && Number.isFinite(row.size_bytes) ? row.size_bytes : 0,
  );
  return facts === null ? { status: 'unsupported' } : { status: 'ok', facts };
}

export async function loadUploadMediaConstraintFacts(
  supabase: SupabaseClient,
  userId: string,
  uploadId: string,
): Promise<MediaConstraintFacts | null> {
  const result = await loadUploadMediaConstraintFactsResult(supabase, userId, uploadId);
  return result.status === 'ok' ? result.facts : null;
}

export function mediaConstraintFactsFromUpload(
  row: { detected_content_type: string | null; declared_content_type: string | null; size_bytes: number | null },
): MediaConstraintFacts | null {
  const contentType = nonEmptyString(row.detected_content_type) ?? nonEmptyString(row.declared_content_type);
  return mediaConstraintFactsOf(contentType, row.size_bytes ?? 0);
}

export async function assertMediaConstraintsForProviders(
  supabase: SupabaseClient,
  userId: string,
  provider: string,
  accountIds: readonly string[],
  media: MediaConstraintFacts | null,
): Promise<void> {
  if (!isSocialProvider(provider)) return;
  await assertWordpressAccountConstraints(supabase, userId, provider, accountIds, media);
}
