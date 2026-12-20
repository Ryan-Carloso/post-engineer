import type { NextResponse } from 'next/server';

import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import type { AccountLimitMap } from '@/lib/publisher/account-limits';
import { PublishPlanError, fieldForPlanError } from '@/lib/publisher/plan';
import { validateRequiredPublishFields } from '@/lib/publisher/required-fields';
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
  requireMedia?: boolean;
  accountLimits?: AccountLimitMap;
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
    accountLimits: fields.accountLimits ?? {},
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

export function publishExistingInputPlanFailure(
  input: PublishExistingRequest,
  userId: string,
  personaId: string | null,
  accountIds: Record<Provider, string[]>,
  route: string,
  accountLimits: AccountLimitMap = {},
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
      mediaRef: input.media.kind === 'upload' ? input.media.uploadId : 'inline-image',
      requireMedia: true,
      accountLimits,
    },
    route,
  );
}

function contextFields(ctx: PublishExistingContext): PublishExistingPlanFields {
  let mediaKind: string | null = null;
  let mediaRef: string | null = null;
  if (ctx.uploadRow !== null) {
    mediaKind = 'upload';
    mediaRef = ctx.uploadRow.id;
  } else if (ctx.image !== null) {
    mediaKind = 'image';
    mediaRef = 'inline-image';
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
    requireMedia: true,
    accountLimits: ctx.accountLimits,
  };
}

export function validatePublishExistingContext(ctx: PublishExistingContext): void {
  validatePublishExistingPlan(contextFields(ctx));
}

export function publishExistingContextFailure(ctx: PublishExistingContext): NextResponse | null {
  return publishExistingPlanFailure(contextFields(ctx), ctx.route);
}
