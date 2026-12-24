import { isRecord } from '@/lib/publisher/types';

export type AccountTarget = { kind: 'published' | 'failed'; source: Record<string, unknown> };

const LINK_FIELDS = ['videoUrl', 'permalink', 'postId'] as const;
const DEFAULT_FAILURE = 'upload API reported account failure';

function hasLink(result: Record<string, unknown>): boolean {
  return LINK_FIELDS.some((name) => {
    const value = result[name];
    return typeof value === 'string' && value !== '';
  });
}

function failure(
  error: string,
  errorCode: string | null = null,
  detail?: string,
  idempotencyKey?: string,
  retryAfterSeconds?: number,
  remoteTerminal?: boolean,
): AccountTarget {
  const source: Record<string, unknown> = { error, errorCode };
  if (typeof detail === 'string' && detail !== '') source.detail = detail;
  if (remoteTerminal === true) source.remoteTerminal = true;
  if (idempotencyKey !== undefined && idempotencyKey !== '') source.idempotencyKey = idempotencyKey;
  if (typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
    source.retryAfterSeconds = retryAfterSeconds;
  }
  return { kind: 'failed', source };
}

function detailOf(result: Record<string, unknown>): string | undefined {
  return typeof result.detail === 'string' && result.detail !== '' ? result.detail : undefined;
}

function errorCodeOf(result: Record<string, unknown>): string | null {
  return typeof result.errorCode === 'string' ? result.errorCode : null;
}

function idempotencyKeyOf(result: Record<string, unknown>): string | undefined {
  return typeof result.idempotencyKey === 'string' && result.idempotencyKey !== ''
    ? result.idempotencyKey
    : undefined;
}

function remoteTerminalOf(result: Record<string, unknown>): boolean {
  return result.remoteTerminal === true;
}

function retryAfterOf(result: Record<string, unknown>): number | undefined {
  const value = result.retryAfterSeconds;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.ceil(value) : undefined;
}

export function interpretResult(result: Record<string, unknown>): AccountTarget {
  if (result.success === true || hasLink(result)) {
    return result.success === false ? { kind: 'failed', source: result } : { kind: 'published', source: result };
  }
  const message = typeof result.error === 'string' && result.error !== '' ? result.error : DEFAULT_FAILURE;
  const parked = failure(
    message,
    errorCodeOf(result),
    detailOf(result),
    idempotencyKeyOf(result),
    retryAfterOf(result),
    remoteTerminalOf(result),
  );
  if (result.pendingRemote !== undefined) parked.source.pendingRemote = result.pendingRemote;
  return parked;
}

function placeholderTarget(results: Record<string, unknown>[]): AccountTarget {
  const [only] = results;
  if (results.length === 1 && only !== undefined) return interpretResult(only);
  const succeeded = results.find((item) => item.success === true);
  if (succeeded !== undefined) return { kind: 'published', source: succeeded };
  const withError = results.find((item) => item.success !== true && typeof item.error === 'string' && item.error !== '');
  const withCode = results.find((item) => errorCodeOf(item) !== null);
  const retryAfterSource =
    withError !== undefined && retryAfterOf(withError) !== undefined
      ? withError
      : results.find((item) => retryAfterOf(item) !== undefined);
  const errorMessage = withError !== undefined && typeof withError.error === 'string' ? withError.error : DEFAULT_FAILURE;
  return failure(
    errorMessage === '' ? DEFAULT_FAILURE : errorMessage,
    withCode === undefined ? null : errorCodeOf(withCode),
    withError === undefined ? undefined : detailOf(withError),
    withError === undefined ? undefined : idempotencyKeyOf(withError),
    retryAfterSource === undefined ? undefined : retryAfterOf(retryAfterSource),
    withError === undefined ? undefined : remoteTerminalOf(withError),
  );
}

export function targetsFromResults(pending: string[], rawResults: unknown): Map<string, AccountTarget> {
  const assigned = new Map<string, AccountTarget>();
  const failAll = (message: string): Map<string, AccountTarget> => {
    for (const accountId of pending) assigned.set(accountId, failure(message));
    return assigned;
  };
  if (!Array.isArray(rawResults)) return failAll('publish returned no per-account results');
  if (rawResults.length === 0) return failAll('publish returned an empty results list');
  const results = rawResults.filter(isRecord);
  if (results.length === 0) return failAll('publish returned no per-account results');

  if (pending.length === 1 && pending[0] === '') {
    assigned.set('', placeholderTarget(results));
    return assigned;
  }

  const byId = new Map<string, Record<string, unknown>>();
  const unlabeled: Record<string, unknown>[] = [];
  for (const item of results) {
    if (typeof item.accountId === 'string' && item.accountId !== '') byId.set(item.accountId, item);
    else unlabeled.push(item);
  }
  const onlyPending = pending[0];
  const onlyResult = results[0];
  if (pending.length === 1 && onlyPending !== undefined && results.length === 1 && onlyResult !== undefined && !byId.has(onlyPending)) {
    assigned.set(onlyPending, interpretResult(onlyResult));
    return assigned;
  }
  let shared = unlabeled.length === 1 ? (unlabeled[0] ?? null) : null;
  if (shared !== null && pending.length > 1 && interpretResult(shared).kind !== 'failed') shared = null;
  for (const accountId of pending) {
    const item = byId.get(accountId) ?? shared;
    assigned.set(accountId, item === null ? failure(DEFAULT_FAILURE) : interpretResult(item));
  }
  return assigned;
}
