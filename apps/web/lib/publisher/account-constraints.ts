import type { SupabaseClient } from '@supabase/supabase-js';

import { isSocialProvider, mediaKindForContentType, type MediaKind } from '@/lib/contracts/providers';
import { PublishPlanError } from '@/lib/publisher/plan';
import { wordpressMediaIssue } from '@/lib/wordpress';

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

export async function assertWordpressAccountConstraints(
  supabase: SupabaseClient,
  userId: string,
  provider: string,
  accountIds: readonly string[],
  media: MediaConstraintFacts | null,
): Promise<void> {
  if (provider !== 'wordpress' || media === null) return;
  const ids = [...new Set(accountIds.map((id) => id.trim()).filter((id) => id !== ''))];
  if (ids.length === 0) return;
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
  if (data === null) return;
  for (const row of data) {
    const record = row as { provider_account_id?: unknown; account_metadata?: unknown };
    if (typeof record.provider_account_id !== 'string') continue;
    const metadata = isRecord(record.account_metadata) ? record.account_metadata : null;
    const issue = wordpressMediaIssue({
      kind: media.kind,
      contentType: media.contentType,
      sizeBytes: media.sizeBytes,
      accountMetadata: metadata,
    });
    if (issue !== null) throw new PublishPlanError(issue);
  }
}

export async function loadUploadMediaConstraintFacts(
  supabase: SupabaseClient,
  uploadId: string,
): Promise<MediaConstraintFacts | null> {
  const { data, error } = await supabase
    .from('video_uploads')
    .select('detected_content_type, declared_content_type, size_bytes')
    .eq('id', uploadId)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to load upload media facts: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!data) return null;
  const row = data as {
    detected_content_type?: unknown;
    declared_content_type?: unknown;
    size_bytes?: unknown;
  };
  const contentType = nonEmptyString(row.detected_content_type) ?? nonEmptyString(row.declared_content_type);
  if (contentType === null) return null;
  const kind = mediaKindForContentType(contentType);
  if (kind === null) return null;
  return {
    kind,
    contentType,
    sizeBytes: typeof row.size_bytes === 'number' && Number.isFinite(row.size_bytes) ? row.size_bytes : 0,
  };
}

export function mediaConstraintFactsFromUpload(
  row: { detected_content_type: string | null; declared_content_type: string | null; size_bytes: number | null },
): MediaConstraintFacts | null {
  const contentType = row.detected_content_type ?? row.declared_content_type;
  if (contentType === null || contentType === '') return null;
  const kind = mediaKindForContentType(contentType);
  if (kind === null) return null;
  return {
    kind,
    contentType,
    sizeBytes: row.size_bytes ?? 0,
  };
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
