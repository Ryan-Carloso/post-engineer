import { logger } from '@/lib/logger';
import {
  facebookFetch,
  graphUrl,
  readOptionalCount,
  readOptionalString,
  readRecord,
  requireEnv,
  type JsonRecord,
} from '@/lib/facebook-graph';

export type DebugTokenSubcase =
  | 'data_missing_or_invalid'
  | 'expires_at_absent'
  | 'expires_at_non_numeric'
  | 'expires_at_past'
  | 'is_valid_false'
  | 'request_failed';

export type DebugTokenExpiry =
  | { kind: 'expires'; seconds: number }
  | { kind: 'never' }
  | { kind: 'unusable'; subcase: DebugTokenSubcase; cause?: unknown };

export function debugTokenSubcasePhrase(subcase: DebugTokenSubcase): string {
  if (subcase === 'data_missing_or_invalid') return 'debug_token data missing or invalid';
  if (subcase === 'expires_at_absent') return 'debug_token expires_at absent';
  if (subcase === 'expires_at_non_numeric') return 'debug_token expires_at non-numeric';
  if (subcase === 'expires_at_past') return 'debug_token expires_at in the past';
  if (subcase === 'is_valid_false') return 'debug_token is_valid false';
  return 'debug_token request failed';
}

function classifyDebugTimestamp(value: unknown, nowSeconds: number): string {
  if (value === undefined) return 'absent';
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'non-numeric';
  if (value === 0) return 'zero';
  return value > nowSeconds ? 'future' : 'past';
}

function logDebugTokenShape(outcome: string, data: JsonRecord | null, nowSeconds: number): void {
  const debug_token_outcome = outcome;
  const debug_token_data_keys = data === null ? [] : Object.keys(data);
  const debug_token_expires_at_class =
    data === null ? 'data_missing' : classifyDebugTimestamp(data.expires_at, nowSeconds);
  const rawIsValid = data === null ? null : data.is_valid;
  const debug_token_is_valid = typeof rawIsValid === 'boolean' ? rawIsValid : null;
  const debug_token_type = data === null ? null : readOptionalString(data, 'type');
  const debug_token_data_access_expires_at_class =
    data === null ? 'data_missing' : classifyDebugTimestamp(data.data_access_expires_at, nowSeconds);
  logger.warn('[facebook] debug_token response shape', { debug_token_outcome, debug_token_data_keys, debug_token_expires_at_class, debug_token_is_valid, debug_token_type, debug_token_data_access_expires_at_class });
}

export async function fetchDebugTokenExpiry(accessToken: string): Promise<DebugTokenExpiry> {
  const appAccessToken = `${requireEnv('FACEBOOK_CLIENT_ID')}|${requireEnv('FACEBOOK_CLIENT_SECRET')}`;
  let body: JsonRecord;
  try {
    body = await facebookFetch(
      'FACEBOOK_TOKEN_FAILED',
      graphUrl('debug_token', { input_token: accessToken, access_token: appAccessToken }),
    );
  } catch (caught) {
    logDebugTokenShape('request_failed', null, Date.now() / 1000);
    return { kind: 'unusable', subcase: 'request_failed', cause: caught };
  }
  const nowSeconds = Date.now() / 1000;
  const data = readRecord(body, 'data');
  if (data === null) {
    logDebugTokenShape('data_missing_or_invalid', null, nowSeconds);
    return { kind: 'unusable', subcase: 'data_missing_or_invalid' };
  }
  if (data.is_valid === false) {
    logDebugTokenShape('is_valid_false', data, nowSeconds);
    return { kind: 'unusable', subcase: 'is_valid_false' };
  }
  if (data.expires_at === undefined) {
    logDebugTokenShape('expires_at_absent', data, nowSeconds);
    return { kind: 'unusable', subcase: 'expires_at_absent' };
  }
  const expiresAt = readOptionalCount(data, 'expires_at');
  if (expiresAt === null) {
    logDebugTokenShape('expires_at_non_numeric', data, nowSeconds);
    return { kind: 'unusable', subcase: 'expires_at_non_numeric' };
  }
  if (expiresAt === 0) {
    logDebugTokenShape('never_expires', data, nowSeconds);
    return { kind: 'never' };
  }
  const seconds = Math.floor(expiresAt - nowSeconds);
  if (seconds <= 0) {
    logDebugTokenShape('expires_at_past', data, nowSeconds);
    return { kind: 'unusable', subcase: 'expires_at_past' };
  }
  return { kind: 'expires', seconds };
}

