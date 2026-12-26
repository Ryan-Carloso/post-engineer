import { httpStatusOf } from '@/lib/account-break';

export const YOUTUBE_REQUIRED_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/youtube.force-ssl',
] as const;

export const YOUTUBE_SCOPE_NOT_GRANTED_MESSAGE =
  'You did not grant the YouTube permission. Connect again and tick the YouTube permission boxes on the Google consent screen.';

export function grantedScopesOf(scope: unknown): string[] | null {
  if (typeof scope !== 'string' || scope.trim() === '') return null;
  return scope.split(/\s+/).filter((entry) => entry !== '');
}

export function missingYouTubeScopes(scope: unknown): string[] | null {
  const granted = grantedScopesOf(scope);
  if (granted === null) return null;
  return YOUTUBE_REQUIRED_SCOPES.filter((required) => !granted.includes(required));
}

export function youtubeScopeNotGrantedError(missingScopes: readonly string[]): Error {
  return new Error(
    `YOUTUBE_SCOPE_NOT_GRANTED: insufficient scopes, missing ${missingScopes.join(' ')}`,
  );
}

function readRecord(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}

function collectReasons(error: unknown): string[] {
  const reasons: string[] = [];
  const apiError = readRecord(readRecord(readRecord(error, 'response'), 'data'), 'error');
  for (const list of [readRecord(error, 'errors'), readRecord(apiError, 'errors'), readRecord(apiError, 'details')]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const reason = readRecord(item, 'reason');
      if (typeof reason === 'string') reasons.push(reason);
    }
  }
  return reasons;
}

export function isInsufficientScopeError(error: unknown): boolean {
  if (httpStatusOf(error) !== 403) return false;
  const reasons = collectReasons(error);
  if (reasons.includes('insufficientPermissions') || reasons.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT')) return true;
  return error instanceof Error && /insufficient authentication scopes/i.test(error.message);
}
