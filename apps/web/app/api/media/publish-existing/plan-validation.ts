import type { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { PublishPlanError, fieldForPlanError } from '@/lib/publisher/plan';
import { validateRequiredPublishFields } from '@/lib/publisher/required-fields';
import { optionalString } from '@/lib/publisher/types';
import {
  loadMastodonAccountLimitsForAccounts,
  mastodonTextLimitsOf,
  type MastodonLimitsByAccount,
  type MastodonTextLimitsByAccount,
} from '@/lib/publisher/mastodon-limits';
import type { PublishExistingContext } from './context';
import type { Provider } from './providers-validation';
import type { PublishExistingRequest } from './schema';

export interface PublishExistingPlanFields {
  userId: string;
  personaId: string | null;
  providers: Provider[];
  accountIds: Record<Provider, string[]>;
  pinterestBoardId: string | null;
  title: string;
  description: string;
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

export function validatePublishExistingPlan(fields: PublishExistingPlanFields): void {
  validateRequiredPublishFields({
    schedule: {
      id: null,
      userId: fields.userId,
      personaId: fields.personaId,
      providers: fields.providers,
      accountIds: fields.accountIds,
      pinterestBoardId: fields.pinterestBoardId,
      personaName: null,
      aiLabel: false,
    },
    title: fields.title,
    description: fields.description,
    boundAccounts: null,
    youtubeTags: fields.youtubeTags ?? null,
    youtubePrivacy: fields.youtubePrivacy ?? null,
    mediaKind: fields.mediaKind ?? null,
    mediaRef: fields.mediaRef ?? null,
    requireMedia: fields.requireMedia ?? false,
    ...(fields.mastodonLimits === undefined ? {} : { mastodonLimits: fields.mastodonLimits }),
    ...(fields.mastodonAccountLimits === undefined ? {} : { mastodonAccountLimits: fields.mastodonAccountLimits }),
    ...(fields.mediaContentType === undefined ? {} : { mediaContentType: fields.mediaContentType }),
    ...(fields.mediaSizeBytes === undefined ? {} : { mediaSizeBytes: fields.mediaSizeBytes }),
  });
}

export function publishExistingPlanFailure(
  fields: PublishExistingPlanFields,
  route: string,
): NextResponse | null {
  try {
    validatePublishExistingPlan(fields);
    return null;
  } catch (error) {
    if (!(error instanceof PublishPlanError)) throw error;
    return apiErrorResponse(400, error.message, {
      route,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: fieldForPlanError(error.message),
    });
  }
}

export async function validatePublishExistingPlanWithAccounts(
  supabase: SupabaseClient,
  fields: PublishExistingPlanFields,
): Promise<void> {
  if (fields.mastodonAccountLimits !== undefined) {
    validatePublishExistingPlan(fields);
    return;
  }
  const mastodonAccountLimits = await loadMastodonAccountLimitsForAccounts(
    supabase,
    fields.userId,
    fields.providers,
    fields.accountIds,
  );
  validatePublishExistingPlan({
    ...fields,
    ...(fields.mastodonLimits === undefined
      ? { mastodonLimits: mastodonTextLimitsOf(mastodonAccountLimits) }
      : {}),
    mastodonAccountLimits,
  });
}

export async function publishExistingPlanFailureWithAccounts(
  supabase: SupabaseClient,
  fields: PublishExistingPlanFields,
  route: string,
): Promise<NextResponse | null> {
  try {
    await validatePublishExistingPlanWithAccounts(supabase, fields);
    return null;
  } catch (error) {
    if (!(error instanceof PublishPlanError)) {
      logger.error('[publish-existing] plan validation failed', error, { userId: fields.userId });
      return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
        route,
        code: ERROR_CODES.INTERNAL_ERROR,
      });
    }
    return apiErrorResponse(400, error.message, {
      route,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: fieldForPlanError(error.message),
    });
  }
}

function publishMediaRef(media: PublishExistingRequest['media']): string | null {
  if (media.kind === 'upload') return media.uploadId;
  if (media.kind === 'text') return null;
  return 'inline-image';
}

export function publishExistingInputPlanFailure(
  input: PublishExistingRequest,
  userId: string,
  personaId: string | null,
  accountIds: Record<Provider, string[]>,
  route: string,
  uploadContentType: string | null = null,
): NextResponse | null {
  return publishExistingPlanFailure(
    {
      userId,
      personaId,
      providers: input.publishing.providers,
      accountIds,
      pinterestBoardId: input.publishing.pinterestBoardId,
      title: input.title,
      description: input.description,
      youtubeTags: input.tags ?? null,
      youtubePrivacy: input.privacyStatus ?? null,
      mediaKind: input.media.kind,
      mediaRef: publishMediaRef(input.media),
      mediaContentType: input.media.kind === 'image' ? input.media.contentType : uploadContentType,
      requireMedia: true,
    },
    route,
  );
}

export async function publishExistingInputPlanFailureWithAccounts(
  supabase: SupabaseClient,
  input: PublishExistingRequest,
  userId: string,
  personaId: string | null,
  accountIds: Record<Provider, string[]>,
  route: string,
  uploadFacts: { contentType: string; sizeBytes: number } | null = null,
): Promise<NextResponse | null> {
  let mediaFacts: { mediaContentType?: string; mediaSizeBytes?: number } = {};
  if (input.media.kind === 'image') mediaFacts = { mediaContentType: input.media.contentType };
  else if (uploadFacts !== null) {
    mediaFacts = { mediaContentType: uploadFacts.contentType, mediaSizeBytes: uploadFacts.sizeBytes };
  }
  return publishExistingPlanFailureWithAccounts(
    supabase,
    {
      userId,
      personaId,
      providers: input.publishing.providers,
      accountIds,
      pinterestBoardId: input.publishing.pinterestBoardId,
      title: input.title,
      description: input.description,
      youtubeTags: input.tags ?? null,
      youtubePrivacy: input.privacyStatus ?? null,
      mediaKind: input.media.kind,
      mediaRef: publishMediaRef(input.media),
      ...mediaFacts,
      requireMedia: true,
    },
    route,
  );
}

function contextFields(ctx: PublishExistingContext): PublishExistingPlanFields {
  let mediaKind: string | null = null;
  let mediaRef: string | null = null;
  let mediaContentType: string | null = null;
  let mediaSizeBytes: number | null = null;
  if (ctx.input.media.kind === 'text') {
    mediaKind = 'text';
  } else if (ctx.uploadRow !== null) {
    mediaKind = 'upload';
    mediaRef = ctx.uploadRow.id;
    mediaContentType =
      optionalString(ctx.uploadRow.detected_content_type) ?? optionalString(ctx.uploadRow.declared_content_type);
    mediaSizeBytes = ctx.uploadRow.size_bytes;
  } else if (ctx.image !== null) {
    mediaKind = 'image';
    mediaRef = 'inline-image';
    mediaContentType = ctx.image.contentType;
    mediaSizeBytes = ctx.image.buffer.length;
  }
  return {
    userId: ctx.userId,
    personaId: ctx.input.personaId,
    providers: ctx.input.publishing.providers,
    accountIds: ctx.accountIds,
    pinterestBoardId: ctx.input.publishing.pinterestBoardId,
    title: ctx.input.title,
    description: ctx.input.description,
    youtubeTags: ctx.input.tags ?? null,
    youtubePrivacy: ctx.input.privacyStatus ?? null,
    mediaKind,
    mediaRef,
    mediaContentType,
    mediaSizeBytes,
    requireMedia: true,
  };
}

export function validatePublishExistingContext(ctx: PublishExistingContext): void {
  validatePublishExistingPlan(contextFields(ctx));
}

export function publishExistingContextFailure(ctx: PublishExistingContext): NextResponse | null {
  return publishExistingPlanFailure(contextFields(ctx), ctx.route);
}

export async function validatePublishExistingContextWithAccounts(
  supabase: SupabaseClient,
  ctx: PublishExistingContext,
): Promise<void> {
  await validatePublishExistingPlanWithAccounts(supabase, contextFields(ctx));
}

export async function publishExistingContextFailureWithAccounts(
  supabase: SupabaseClient,
  ctx: PublishExistingContext,
): Promise<NextResponse | null> {
  return publishExistingPlanFailureWithAccounts(supabase, contextFields(ctx), ctx.route);
}
