import type { SupabaseClient } from '@supabase/supabase-js';
import {
  SCHEDULE_ACCOUNT_COLUMNS,
  SOCIAL_PROVIDERS,
  isSocialProvider,
  isTextOnlyProvider,
  providerRequiresMedia,
  type SocialProvider,
} from '@/lib/contracts/providers';
import { PublishPlanError, publishMediaChoice, validatePublishPlan } from '@/lib/publisher/plan';
import { assertWordpressAccountConstraints, loadUploadMediaConstraintFacts } from '@/lib/publisher/account-constraints';
import { createPublisherStore } from '@/lib/publisher/store';
import {
  loadMastodonAccountLimits,
  mastodonTextLimitsOf,
  validateMastodonMediaLimitsForAccounts,
  type MastodonLimitsByAccount,
  type MastodonTextLimitsByAccount,
} from '@/lib/publisher/mastodon-limits';
import { isRecord, optionalString, type PublishSchedule } from '@/lib/publisher/types';
import { storedPathBelongs } from '@/lib/upload/stored-media-path';

export interface RequiredPublishFields {
  schedule: PublishSchedule;
  title: string | null;
  description: string | null;
  boundAccounts: Record<string, string[]> | null;
  youtubeTags?: readonly string[] | null;
  youtubePrivacy?: string | null;
  mediaKind?: string | null;
  mediaRef?: string | null;
  mediaContentType?: string | null;
  requireMedia?: boolean;
  mastodonLimits?: MastodonTextLimitsByAccount;
  mastodonAccountLimits?: MastodonLimitsByAccount;
  mediaSizeBytes?: number | null;
}

export interface StoredPublishSlot {
  title: string | null;
  description: string | null;
  media_kind: string | null;
  media_ref: string | null;
  media_content_type?: string | null;
  youtube_tags: string[] | null;
  youtube_privacy: string | null;
}

function mediaIssue(
  providers: readonly string[],
  mediaKind: string | null | undefined,
  mediaRef: string | null | undefined,
): string | null {
  const known = providers.filter((provider) => isSocialProvider(provider));
  const textOnly = known.filter((provider) => isTextOnlyProvider(provider));
  const mediaProviders = known.filter((provider) => providerRequiresMedia(provider));
  if (textOnly.length > 0 && mediaProviders.length > 0) {
    return `cannot mix text-only providers (${textOnly.join(', ')}) with media providers (${mediaProviders.join(', ')}) in one slot`;
  }
  if (textOnly.length > 0) {
    if (mediaKind === 'text') return null;
    if (mediaKind === 'upload' || mediaKind === 'image') {
      return `${textOnly.join(', ')} publish text only: remove the media upload`;
    }
    return `text media is required to publish to ${textOnly.join(', ')}`;
  }
  if (mediaKind === 'text') {
    return `${known.join(', ')} require a video or image upload: text-only posts are not accepted`;
  }
  if ((mediaKind !== 'upload' && mediaKind !== 'image') || !mediaRef) {
    return 'media is required: attach a video or image upload before publishing';
  }
  return null;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item !== '');
}

export function publishScheduleFromRow(raw: unknown): PublishSchedule {
  const row = isRecord(raw) ? raw : {};
  const accountIds = {} as Record<SocialProvider, string[]>;
  for (const provider of SOCIAL_PROVIDERS) {
    accountIds[provider] = stringList(row[SCHEDULE_ACCOUNT_COLUMNS[provider]]);
  }
  return {
    id: optionalString(row.id),
    userId: optionalString(row.user_id),
    personaId: optionalString(row.persona_id),
    providers: stringList(row.providers),
    accountIds,
    pinterestBoardId: optionalString(row.pinterest_board_id),
    personaName: null,
    aiLabel: false,
  };
}

export function validateRequiredPublishFields(fields: RequiredPublishFields): void {
  const mastodonTextLimits =
    fields.mastodonLimits ??
    (fields.mastodonAccountLimits === undefined ? {} : mastodonTextLimitsOf(fields.mastodonAccountLimits));
  const issue = mediaIssue(fields.schedule.providers, fields.mediaKind, fields.mediaRef);
  if (
    issue !== null &&
    (fields.mediaKind === 'text' ||
      fields.schedule.providers.some((provider) => isSocialProvider(provider) && isTextOnlyProvider(provider)))
  ) {
    throw new PublishPlanError(issue);
  }
  validatePublishPlan(
    fields.schedule,
    fields.title ?? '',
    fields.description ?? '',
    fields.boundAccounts,
    {
      tags: fields.youtubeTags ?? null,
      privacy: fields.youtubePrivacy ?? null,
    },
    publishMediaChoice(fields.mediaKind, fields.mediaContentType),
    mastodonTextLimits,
  );
  if (fields.requireMedia === true && issue !== null) throw new PublishPlanError(issue);
  validateMastodonUploadFacts(fields);
}

function validateMastodonUploadFacts(fields: RequiredPublishFields): void {
  if (fields.mastodonAccountLimits === undefined || !fields.schedule.providers.includes('mastodon')) return;
  const hasContentType = typeof fields.mediaContentType === 'string' && fields.mediaContentType !== '';
  const hasSize =
    typeof fields.mediaSizeBytes === 'number' && Number.isFinite(fields.mediaSizeBytes) && fields.mediaSizeBytes >= 0;
  if (
    fields.mediaKind === 'upload' &&
    (fields.mediaContentType === null || fields.mediaSizeBytes === null) &&
    (!hasContentType || !hasSize)
  ) {
    throw new PublishPlanError('mastodon publish media type or size could not be confirmed');
  }
  if (hasContentType && hasSize) {
    validateMastodonMediaLimitsForAccounts(fields.schedule.accountIds.mastodon, fields.mastodonAccountLimits, {
      contentType: fields.mediaContentType as string,
      sizeBytes: fields.mediaSizeBytes as number,
    });
  }
}

export async function loadPersonaBoundAccounts(
  supabase: SupabaseClient,
  personaId: string,
): Promise<Record<string, string[]>> {
  const { data, error } = await supabase
    .from('persona_default_accounts')
    .select('provider, provider_account_id')
    .eq('persona_id', personaId);
  if (error) throw new Error(`Failed to list persona default accounts: ${error.message}`);
  const bound: Record<string, string[]> = {};
  for (const row of data ?? []) {
    if (typeof row.provider !== 'string' || typeof row.provider_account_id !== 'string') continue;
    if (row.provider_account_id === '') continue;
    const accounts = bound[row.provider] ?? [];
    accounts.push(row.provider_account_id);
    bound[row.provider] = accounts;
  }
  return bound;
}

async function assertStoredWordpressConstraints(
  supabase: SupabaseClient,
  slot: StoredPublishSlot,
  schedule: PublishSchedule,
): Promise<void> {
  const accountIds = schedule.accountIds.wordpress;
  if (slot.media_kind === 'upload' && typeof slot.media_ref === 'string' && slot.media_ref !== '') {
    if (schedule.userId === null) {
      throw new PublishPlanError('media: WordPress account limits require an owner user id');
    }
    const media = await loadUploadMediaConstraintFacts(supabase, schedule.userId, slot.media_ref);
    await assertWordpressAccountConstraints(supabase, schedule.userId, 'wordpress', accountIds, media);
    return;
  }
  if (slot.media_kind !== 'image') return;
  const contentType = typeof slot.media_content_type === 'string' ? slot.media_content_type.trim() : '';
  if (contentType === '') {
    throw new PublishPlanError('media: WordPress image content type is missing');
  }
  const ref = typeof slot.media_ref === 'string' ? slot.media_ref : '';
  if (schedule.userId === null || ref === '' || !storedPathBelongs('uploads', ref, schedule.userId)) {
    throw new PublishPlanError('media: WordPress image storage path is invalid');
  }
  const store = createPublisherStore(supabase);
  const head = store.headStorageObject === undefined ? null : await store.headStorageObject('uploads', ref);
  if (head === null || !Number.isFinite(head.sizeBytes) || head.sizeBytes <= 0) {
    throw new PublishPlanError('media: WordPress image could not be verified in storage');
  }
  await assertWordpressAccountConstraints(supabase, schedule.userId, 'wordpress', accountIds, {
    kind: 'image',
    contentType,
    sizeBytes: head.sizeBytes,
  });
}

async function uploadMediaFacts(
  supabase: SupabaseClient,
  slot: StoredPublishSlot,
  schedule: PublishSchedule,
): Promise<{ contentType: string; sizeBytes: number } | null> {
  if (!schedule.providers.includes('mastodon')) return null;
  if (slot.media_kind !== 'upload' || slot.media_ref === null || slot.media_ref === '') return null;
  const { data, error } = await supabase
    .from('video_uploads')
    .select('declared_content_type, detected_content_type, size_bytes')
    .eq('id', slot.media_ref)
    .maybeSingle();
  if (error) throw new Error(`Failed to load upload media facts: ${error.message}`);
  if (!isRecord(data)) {
    throw new PublishPlanError('mastodon publish media upload was not found');
  }
  const detected = typeof data.detected_content_type === 'string' ? data.detected_content_type : '';
  const declared = typeof data.declared_content_type === 'string' ? data.declared_content_type : '';
  const stored = slot.media_content_type === null || slot.media_content_type === undefined ? '' : slot.media_content_type;
  let contentType = stored;
  if (detected !== '') contentType = detected;
  else if (declared !== '') contentType = declared;
  const sizeBytes = typeof data.size_bytes === 'number' && Number.isFinite(data.size_bytes) ? data.size_bytes : null;
  if (contentType === '' || sizeBytes === null) {
    throw new PublishPlanError('mastodon publish media type or size could not be confirmed');
  }
  return { contentType, sizeBytes };
}

export async function validateStoredPublishSlot(
  supabase: SupabaseClient,
  slot: StoredPublishSlot,
  scheduleRow: unknown,
): Promise<void> {
  const schedule = publishScheduleFromRow(scheduleRow);
  const boundAccounts = schedule.personaId === null ? null : await loadPersonaBoundAccounts(supabase, schedule.personaId);
  const mastodonAccountLimits = schedule.providers.includes('mastodon')
    ? await loadMastodonAccountLimits(supabase, schedule.userId, schedule.accountIds.mastodon)
    : undefined;
  const media = mastodonAccountLimits === undefined ? null : await uploadMediaFacts(supabase, slot, schedule);
  validateRequiredPublishFields({
    schedule,
    title: slot.title,
    description: slot.description,
    boundAccounts,
    youtubeTags: slot.youtube_tags,
    youtubePrivacy: slot.youtube_privacy,
    mediaKind: slot.media_kind,
    mediaRef: slot.media_ref,
    mediaContentType: slot.media_content_type ?? null,
    requireMedia: true,
    ...(mastodonAccountLimits === undefined ? {} : { mastodonAccountLimits }),
    ...(media === null ? {} : { mediaContentType: media.contentType, mediaSizeBytes: media.sizeBytes }),
  });
  if (schedule.providers.includes('wordpress')) {
    await assertStoredWordpressConstraints(supabase, slot, schedule);
  }
}
