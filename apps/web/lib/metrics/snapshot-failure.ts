import { httpStatusOf, isUnauthorizedError } from '../account-break';
import { AccountNotFoundError, AuthError } from '../errors';
import { isPermanentFacebookInsightsError } from '../meta-error-code';

export type SnapshotFailureKind = 'account_gone' | 'token_dead' | 'media_gone' | 'insights_unavailable' | 'transient';

export const METRICS_NULL_REASONS = [
  'not_reported', 'no_counters', 'pending', 'token_dead', 'account_gone',
  'media_gone', 'insights_unavailable', 'transient', 'unresolved_target',
] as const;

export type MetricsNullReason = (typeof METRICS_NULL_REASONS)[number];

function numericField(error: unknown, key: string): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const value = (error as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function isAccountGone(error: unknown): boolean {
  if (error instanceof AccountNotFoundError) return true;
  return error instanceof AuthError && error.authType === 'account_not_found';
}

export function classifySnapshotFailure(error: unknown): SnapshotFailureKind {
  if (isAccountGone(error)) return 'account_gone';
  if (isUnauthorizedError(error)) return 'token_dead';
  if (httpStatusOf(error) === 404) return 'media_gone';
  if (numericField(error, 'providerCode') === 100 && numericField(error, 'providerSubcode') === 33) {
    return 'media_gone';
  }
  if (isPermanentFacebookInsightsError(error)) return 'insights_unavailable';
  return 'transient';
}

export interface SnapshotFailureDetails {
  status: number | undefined;
  metaCode: number | undefined;
  metaSubcode: number | undefined;
}

export function snapshotFailureDetails(error: unknown): SnapshotFailureDetails {
  return {
    status: httpStatusOf(error),
    metaCode: numericField(error, 'providerCode'),
    metaSubcode: numericField(error, 'providerSubcode'),
  };
}
