import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { apiErrorResponse } from '@/lib/api-error';
import { trackApiEvent } from '@/lib/analytics';
import { logger } from '@/lib/logger';
import { allAccountsPublished } from '@/lib/publisher/media-retention';
import { scrubErrorText } from '@/lib/publisher/scrub-error';
import { accountFailure } from '@/lib/upload/account-error';
import type { ContentUploadAccountResult } from '@/lib/upload/content-upload-result';
import { buildUploadErrorResponse } from '@/lib/upload/handlers';
import { PUBLISH_ACCOUNT_FIELDS, isTextOnlyProvider } from '@/lib/contracts/providers';
import type { NearDuplicateCopyWarning } from '@/lib/contracts/schedule-warnings';
import { createPublishLedgerClient, mergePartitionResults, partitionPublishAccounts, type PublishLedgerPartition } from '@/lib/upload/publish-ledger';
import { claimDirectPublish } from '@/lib/upload/publish-ledger-direct';
import { startLedgerHeartbeat } from '@/lib/upload/publish-ledger-heartbeat';
import { releaseGrantedClaims, settlePartition } from '@/lib/upload/publish-ledger-settle';
import { dispatchPublish } from '@/lib/videos/publish-uploaded';
import { ownerScopedStoredRef } from '@/lib/upload/stored-media-path';
import { VideoUploadError, claimUploadForPublish, createSupabaseVideoUploadStore } from '@/lib/videos/signed-upload';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';
import { markVideoScriptUsed } from '@/lib/video-scripts/mark-used';
import type { Provider } from './providers-validation';
import { fieldsFor, type PublishExistingContext } from './context';
import { ExistingMediaError } from './media-resolve';
import { discardThumbnailUpload } from './thumbnail-media';
import { buildExistingMediaForm } from './publish-form';
import type { PublishExistingRequest } from './schema';
import { warningsField } from './warnings-field';
import { creditPublishForm, type PostCreditLimits } from '@/lib/publisher/post-credit';
import { PublishPlanError, fieldForPlanError } from '@/lib/publisher/plan';
import { ERROR_CODES } from '@/lib/error-codes';
import { validatePublishExistingContextWithAccounts } from './plan-validation';

export interface AsapLedger {
  client: SupabaseClient;
  partitions: Map<Provider, PublishLedgerPartition>;
}

export interface MonthlyLimitReached {
  limit: number;
  published: number;
}

export interface ProviderPublish {
  provider: string;
  success: boolean;
  results: ContentUploadAccountResult[];
}

export class PartialPublishError extends Error {
  readonly publishes: ProviderPublish[];
  readonly cause: unknown;

  constructor(publishes: ProviderPublish[], cause: unknown) {
    super(
      scrubErrorText(
        cause instanceof Error ? cause.message : 'publish-existing stopped part-way through its providers',
        200,
      ),
    );
    this.name = 'PartialPublishError';
    this.publishes = publishes;
    this.cause = cause;
  }
}

export function asapScopeKey(idempotencyId: string): string {
  return `direct:existing:${idempotencyId}`;
}

export async function releaseAsapLedger(ledger: AsapLedger, error: unknown): Promise<void> {
  await Promise.all([...ledger.partitions.values()].map((partition) => releaseGrantedClaims(ledger.client, partition, error)));
}

export async function claimAsapLedger(
  scopeKey: string,
  userId: string,
  providers: Provider[],
  accountIds: Record<Provider, string[]>,
  monthlyLimit: number | null,
): Promise<AsapLedger | MonthlyLimitReached> {
  const ledger: AsapLedger = { client: createPublishLedgerClient(), partitions: new Map() };
  const accounts = providers.flatMap((provider) => (accountIds[provider] ?? []).map((accountId) => ({ provider, accountId })));
  const claims = await claimDirectPublish(ledger.client, scopeKey, userId, accounts, monthlyLimit);
  if (claims.outcome === 'monthly_limit_reached') return { limit: claims.limit, published: claims.published };
  try {
    for (const provider of providers) {
      const form = new FormData();
      for (const account of accounts) {
        if (account.provider === provider) form.append(PUBLISH_ACCOUNT_FIELDS[provider], account.accountId);
      }
      ledger.partitions.set(
        provider,
        await partitionPublishAccounts(ledger.client, scopeKey, provider, userId, form, {}, async ({ accountId }) =>
          claims.claimOf({ provider, accountId })),
      );
    }
  } catch (error) {
    await claims.release();
    throw error;
  }
  return ledger;
}

export function hasGrantedAccounts(ledger: AsapLedger): boolean {
  return [...ledger.partitions.values()].some((partition) => partition.granted.length > 0);
}

function asapResponse(
  input: Omit<PublishExistingRequest, 'personaId'>,
  userId: string,
  logId: string,
  publishes: ProviderPublish[],
  replayed: boolean,
  copyWarning: NearDuplicateCopyWarning | null = null,
): NextResponse {
  const derived = publishes.map((publish) => ({ ...publish, success: publish.results.some((result) => result.success) }));
  const success = derived.every((publish) => publish.success);
  trackApiEvent('publish_existing_asap', {
    user_id: userId,
    mediaKind: input.media.kind,
    providers: input.publishing.providers,
    success,
    replayed,
  });
  return NextResponse.json({
    success,
    mode: 'asap',
    mediaKind: input.media.kind,
    replayed,
    publishes: derived,
    logId,
    ...warningsField(copyWarning),
  });
}

export function asapReplayResponse(
  input: PublishExistingRequest,
  userId: string,
  logId: string,
  ledger: AsapLedger,
  copyWarning: NearDuplicateCopyWarning | null = null,
): NextResponse {
  const publishes = [...ledger.partitions.entries()].map(([provider, partition]) => ({
    provider,
    success: false,
    results: mergePartitionResults(partition, []),
  }));
  return asapResponse(input, userId, logId, publishes, true, copyWarning);
}

async function publishToProvider(
  provider: Provider,
  media: { content: Blob | Buffer; contentType: string } | null,
  ctx: PublishExistingContext,
  ledger: AsapLedger | null,
  creditLimits: PostCreditLimits,
  storedRef?: { bucket: 'videos' | 'uploads'; path: string },
  extras: { content: Blob | Buffer; contentType: string; storedRef: { bucket: 'videos' | 'uploads'; path: string } | null }[] = [],
): Promise<ProviderPublish> {
  const partition = ledger?.partitions.get(provider) ?? null;
  const accountIds = partition !== null ? partition.granted.map((granted) => granted.accountId) : (ctx.accountIds[provider] ?? []);
  if (ledger !== null && partition !== null && accountIds.length === 0) {
    return { provider, success: false, results: mergePartitionResults(partition, []) };
  }
  const stopHeartbeat = ledger !== null && partition !== null ? startLedgerHeartbeat(ledger.client, partition) : null;
  try {
    const form = buildExistingMediaForm(
      provider,
      fieldsFor(ctx.input, provider, accountIds, ctx.aiLabel, ctx.publishKey),
      media === null ? null : media.content,
      media === null ? 'text/plain' : media.contentType,
      ctx.thumbnail,
      storedRef ?? null,
      extras,
    );
    creditPublishForm(form, provider, accountIds, creditLimits);
    let response;
    try {
      response = await dispatchPublish(provider, form, ctx.userId, ctx.logId, ctx.startTime);
    } catch (error) {
      logger.error('[publish-existing] provider publish threw', error, { provider, logId: ctx.logId, user_id: ctx.userId });
      if (ledger !== null && partition !== null) await releaseGrantedClaims(ledger.client, partition, error);
      const failures = accountIds.length > 0 ? accountIds.map((accountId) => accountFailure(accountId, error)) : [accountFailure('', error)];
      return { provider, success: false, results: partition !== null ? mergePartitionResults(partition, failures) : failures };
    }
    const results =
      ledger !== null && partition !== null
        ? await settlePartition(ledger.client, partition, response.results, new Set())
        : response.results;
    return { provider, success: response.success, results };
  } finally {
    stopHeartbeat?.();
  }
}

function mediaErrorResponse(error: unknown, ctx: PublishExistingContext): NextResponse {
  if (error instanceof PublishPlanError) {
    return apiErrorResponse(400, error.message, {
      route: ctx.route,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: fieldForPlanError(error.message),
    });
  }
  if (error instanceof ExistingMediaError || error instanceof VideoUploadError) {
    return apiErrorResponse(error.status, error.message, { route: ctx.route, code: error.code });
  }
  if (error instanceof PartialPublishError) {
    const publishes = error.publishes.map((publish) => ({
      ...publish,
      success: publish.results.some((result) => result.success),
    }));
    return apiErrorResponse(500, error.message, {
      route: ctx.route,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: error.cause,
      extra: {
        mode: 'asap',
        mediaKind: ctx.input.media.kind,
        publishes,
        logId: ctx.logId,
      },
    });
  }
  return buildUploadErrorResponse(error, ctx.logId, ctx.startTime);
}

function publishStatuses(publishes: ProviderPublish[]): Array<{ status: string }> {
  return publishes.flatMap((publish) => publish.results.map((result) => ({ status: result.success ? 'published' : 'failed' })));
}

async function validateHeldMediaPlan(ctx: PublishExistingContext, ledger: AsapLedger | null): Promise<PostCreditLimits> {
  try {
    return await validatePublishExistingContextWithAccounts(ctx.supabase, ctx);
  } catch (error) {
    if (ledger !== null) await releaseAsapLedger(ledger, error);
    throw error;
  }
}

type ClaimedUpload = Awaited<ReturnType<typeof claimUploadForPublish>>;

async function claimAllUploads(
  store: ReturnType<typeof createSupabaseVideoUploadStore>,
  storage: ReturnType<typeof createVideoUploadStorage>,
  ctx: PublishExistingContext,
  ledger: AsapLedger | null,
  uploadIds: string[],
  providers: Provider[],
): Promise<ClaimedUpload[]> {
  const claimedList: ClaimedUpload[] = [];
  try {
    for (const uploadId of uploadIds) {
      claimedList.push(await claimUploadForPublish(store, storage, ctx.userId, uploadId, new Date(), providers));
    }
  } catch (error) {
    await releaseClaimedUploads(claimedList);
    if (ledger !== null) await releaseAsapLedger(ledger, error);
    throw error;
  }
  return claimedList;
}

async function releaseClaimedUploads(claimedList: ClaimedUpload[]): Promise<void> {
  for (const claimed of claimedList) {
    try {
      await claimed.release();
    } catch (releaseError) {
      logger.warn('[publish-existing] claimed upload release failed during cleanup', {
        upload_id: claimed.row.id,
        error: releaseError instanceof Error ? releaseError.message : String(releaseError),
      });
    }
  }
}

async function publishHeldUpload(
  ctx: PublishExistingContext,
  ledger: AsapLedger | null,
  keepMediaOnFailure: boolean,
  providers: Provider[],
  creditLimits: PostCreditLimits,
): Promise<ProviderPublish[]> {
  const { userId } = ctx;
  const uploadRow = ctx.uploadRow;
  if (uploadRow === null) throw new Error('publishHeldUpload requires a verified upload row');
  const publishes: ProviderPublish[] = [];
  const store = createSupabaseVideoUploadStore();
  const storage = createVideoUploadStorage();
  const uploadIds = ctx.uploadRows.length > 0 ? ctx.uploadRows.map((row) => row.id) : [uploadRow.id];
  const claimedList = await claimAllUploads(store, storage, ctx, ledger, uploadIds, providers);
  const [claimed] = claimedList;
  if (claimed === undefined) throw new Error('publishHeldUpload claimed no uploads');
  let completed = false;
  try {
    for (const provider of providers) {
      publishes.push(
        await publishToProvider(
          provider,
          { content: claimed.media, contentType: claimed.contentType },
          ctx,
          ledger,
          creditLimits,
          ownerScopedStoredRef('videos', claimed.row.storage_path, userId),
          claimedList.slice(1).map((extra) => ({
            content: extra.media,
            contentType: extra.contentType,
            storedRef: ownerScopedStoredRef('videos', extra.row.storage_path, userId) ?? null,
          })),
        ),
      );
    }
    completed = true;
  } catch (error) {
    throw new PartialPublishError(publishes, error);
  } finally {
    const keep = keepMediaOnFailure && !(completed && allAccountsPublished(publishStatuses(publishes)));
    if (!keep) {
      for (const item of claimedList) {
        const { error: removeError } = await storage.remove([item.row.storage_path]);
        if (removeError) {
          logger.error('[publish-existing] claimed upload cleanup failed', removeError, { upload_id: item.row.id, user_id: userId });
        }
      }
      if (ctx.thumbnailRow !== null) await discardThumbnailUpload(ctx.thumbnailRow, userId);
    }
    await releaseClaimedUploads(claimedList);
  }
  return publishes;
}

export async function publishHeldMedia(
  ctx: PublishExistingContext,
  ledger: AsapLedger | null,
  keepMediaOnFailure = false,
): Promise<ProviderPublish[]> {
  const creditLimits = await validateHeldMediaPlan(ctx, ledger);
  const providers: Provider[] = ctx.input.publishing.providers;
  if (ctx.uploadRow !== null) {
    return publishHeldUpload(ctx, ledger, keepMediaOnFailure, providers, creditLimits);
  }
  const publishes: ProviderPublish[] = [];

  const textMedia = ctx.input.media.kind === 'text';
  let media: { content: Buffer; contentType: string } | null = null;
  try {
    if (ctx.image !== null) {
      media = { content: ctx.image.buffer, contentType: ctx.image.contentType };
    } else if (!textMedia) {
      throw new Error('publish-existing reached the ASAP branch without verified media');
    }
  } catch (error) {
    if (ledger !== null) await releaseAsapLedger(ledger, error);
    throw error;
  }
  try {
    for (const provider of providers) {
      const targetMedia = isTextOnlyProvider(provider) ? null : media;
      publishes.push(await publishToProvider(provider, targetMedia, ctx, ledger, creditLimits));
    }
  } catch (error) {
    throw new PartialPublishError(publishes, error);
  }
  return publishes;
}

async function markScriptUsedIfPublished(ctx: PublishExistingContext, anyPublished: boolean): Promise<void> {
  if (!anyPublished || ctx.input.scriptId === undefined) return;
  try {
    await markVideoScriptUsed(ctx.supabase, ctx.userId, ctx.input.scriptId, 'publish-existing');
  } catch (error) {
    logger.warn('[publish-existing] script-used bookkeeping failed after publish', {
      script_id: ctx.input.scriptId,
      log_id: ctx.logId,
      user_id: ctx.userId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function publishExistingMediaAsap(ctx: PublishExistingContext, ledger: AsapLedger | null): Promise<NextResponse> {
  try {
    const publishes = await publishHeldMedia(ctx, ledger);
    const anyPublished = publishes.some((publish) => publish.results.some((result) => result.success));
    await markScriptUsedIfPublished(ctx, anyPublished);
    return asapResponse(ctx.input, ctx.userId, ctx.logId, publishes, false, ctx.copyWarning);
  } catch (error) {
    if (error instanceof PartialPublishError) {
      const anyPublished = error.publishes.some((publish) => publish.results.some((result) => result.success));
      await markScriptUsedIfPublished(ctx, anyPublished);
    }
    return mediaErrorResponse(error, ctx);
  }
}
