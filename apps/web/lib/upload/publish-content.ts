import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { runAfterResponse } from '@/lib/after-response';
import { logger } from '@/lib/logger';
import type { SocialProvider } from '@/lib/providers/registry';
import type { ContentUploadAccountResult } from '@/lib/upload/content-upload-result';
import { PUBLISH_HANDLERS, type PublishHandlerResponse, type PublishWaits } from '@/lib/upload/publish-handlers';
import { classifyUploadAccountError } from '@/lib/upload/account-error';
import { isUserAccountErrorCode, type UploadAccountErrorCode } from '@/lib/upload/account-error-codes';
import { uploadErrorStatus, uploadRejectionCode } from '@/lib/upload/upload-error-status';
import {
  createPublishLedgerClient,
  isValidPublishScopeKey,
  mergePartitionResults,
  partitionPublishAccounts,
  type LedgerClaimIntents,
  type LedgerGranted,
  type PublishLedgerPartition,
} from '@/lib/upload/publish-ledger';
import { releaseGrantedClaims, settlePartition } from '@/lib/upload/publish-ledger-settle';
import { reportPublishedDespiteNeedsReconnect } from '@/lib/upload/needs-reconnect-publish';
import { startLedgerHeartbeat } from '@/lib/upload/publish-ledger-heartbeat';

export interface PublishContentInput {
  provider: SocialProvider;
  userId: string;
  formData: FormData;
  scopeKeyRaw: unknown;
  logId: string;
  startTime: number;
  waits?: PublishWaits;
  ledgerIntents?: LedgerClaimIntents;
}

interface PublishContentCompleted {
  ok: true;
  response: PublishHandlerResponse;
  ledgerClaims?: LedgerGranted[];
}

export interface PublishContentRejected {
  ok: false;
  status: number;
  errorCode: UploadAccountErrorCode;
  error: string;
  detail?: string;
  retryAfterSeconds?: number;
  cause: unknown;
}

export type PublishContentResult = PublishContentCompleted | PublishContentRejected;

function rejection(cause: unknown): PublishContentRejected {
  const status = uploadErrorStatus(cause);
  const classified = classifyUploadAccountError(cause);
  const fallback = uploadRejectionCode(status);
  const errorCode =
    classified.errorCode === 'upload_limit' || classified.errorCode === 'rc_quota' || classified.errorCode === 'content_rejected' || classified.errorCode === 'publish_unknown' || isUserAccountErrorCode(classified.errorCode)
      ? classified.errorCode
      : fallback;
  return {
    ok: false,
    status,
    errorCode,
    error: cause instanceof Error ? cause.message : 'Unknown upload error',
    cause,
    ...(classified.detail === undefined ? {} : { detail: classified.detail }),
    ...(classified.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: classified.retryAfterSeconds }),
  };
}

function callHandler(input: PublishContentInput, form: FormData): Promise<PublishHandlerResponse> {
  const { provider, userId, logId, startTime, waits } = input;
  const handler = PUBLISH_HANDLERS[provider];
  return waits === undefined ? handler(form, userId, logId, startTime) : handler(form, userId, logId, startTime, waits);
}

interface Dispatched {
  response: PublishHandlerResponse;
  ledgerClaims: LedgerGranted[];
}

function grantedClaimsOf(partition: PublishLedgerPartition | null): LedgerGranted[] {
  if (partition === null) return [];
  return partition.granted.map((granted) => ({
    accountId: granted.accountId,
    claimToken: granted.claimToken,
    scopeKey: partition.scopeKey,
  }));
}

function withMergedResults(response: PublishHandlerResponse, results: ContentUploadAccountResult[]): PublishHandlerResponse {
  return {
    ...response,
    success: results.some((result) => result.success),
    successCount: results.filter((result) => result.success).length,
    results,
  };
}

function parkedAccountsOf(response: PublishHandlerResponse): Set<string> {
  const pending = response.pending;
  return new Set(pending === undefined ? [] : pending.map((item) => item.accountId));
}

function checkReconnectFlags(input: PublishContentInput, response: PublishHandlerResponse): void {
  if (response.results === undefined) return;
  const parked = parkedAccountsOf(response);
  const published = response.results.flatMap((result) => (result.success && !parked.has(result.accountId) ? [result.accountId] : []));
  if (published.length === 0) return;
  void runAfterResponse('reconnect flag check', () =>
    reportPublishedDespiteNeedsReconnect(input.userId, input.provider, published, new Date(input.startTime)));
}

async function settleResponse(
  ledgerClient: SupabaseClient,
  partition: PublishLedgerPartition,
  response: PublishHandlerResponse,
): Promise<Dispatched> {
  const merged = await settlePartition(ledgerClient, partition, response.results, parkedAccountsOf(response));
  return { response: withMergedResults(response, merged), ledgerClaims: grantedClaimsOf(partition) };
}

async function dispatch(input: PublishContentInput): Promise<Dispatched> {
  const { provider, userId, formData, scopeKeyRaw } = input;
  const scopeKey = isValidPublishScopeKey(scopeKeyRaw) ? scopeKeyRaw : null;
  const ledgerClient = scopeKey !== null ? createPublishLedgerClient() : null;
  let partition: PublishLedgerPartition | null = null;
  if (scopeKey !== null && ledgerClient !== null) {
    partition = await partitionPublishAccounts(
      ledgerClient,
      scopeKey,
      provider,
      userId,
      formData,
      input.ledgerIntents ?? {},
    );
  }

  const stopHeartbeat =
    partition !== null && partition.granted.length > 0 && ledgerClient !== null
      ? startLedgerHeartbeat(ledgerClient, partition)
      : null;
  try {
    if (partition !== null && partition.granted.length === 0) {
      return { response: withMergedResults({ success: false, results: [] }, mergePartitionResults(partition, [])), ledgerClaims: [] };
    }
    const handlerForm = partition !== null ? partition.formData : formData;
    let response: PublishHandlerResponse;
    try {
      response = await callHandler(input, handlerForm);
    } catch (error) {
      if (partition !== null && ledgerClient !== null) {
        await releaseGrantedClaims(ledgerClient, partition, error);
      }
      throw error;
    }
    checkReconnectFlags(input, response);
    if (partition !== null && ledgerClient !== null) return settleResponse(ledgerClient, partition, response);
    return { response, ledgerClaims: [] };
  } finally {
    stopHeartbeat?.();
  }
}

export async function publishContent(input: PublishContentInput): Promise<PublishContentResult> {
  try {
    const { response, ledgerClaims } = await dispatch(input);
    logger.info('[upload-content] handler finalizado', {
      provider: input.provider,
      success: response.success,
      logId: input.logId,
    });
    return { ok: true, response, ledgerClaims };
  } catch (error) {
    return rejection(error);
  }
}
