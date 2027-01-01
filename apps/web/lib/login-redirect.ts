import { isSafeNextPath } from '@/lib/safe-next-path';

export const PROD_AUTH_CALLBACK = 'https://post-engineer.com/auth/callback';

export const safeNext = (value: string | null): string | null => (isSafeNextPath(value) ? value : null);

export function shouldShowOAuthDebug(hostname: string): boolean {
  return isLoopbackHost(hostname);
}

export function hostnameFromOrigin(origin: string | null): string | null {
  if (origin === null) return null;
  try {
    return new URL(origin).hostname;
  } catch {
    return null;
  }
}

function withSafeNext(callback: string, next: string | null): string {
  return next === null ? callback : `${callback}?next=${encodeURIComponent(next)}`;
}

function callbackFor(origin: string): string | null {
  try {
    const url = new URL(origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username !== '' || url.password !== '') return null;
    return `${origin}/auth/callback`;
  } catch {
    return null;
  }
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

export function resolveLoginRedirectUrl(origin: string, next: string | null): string {
  const callback = callbackFor(origin);
  if (callback === null) return withSafeNext(PROD_AUTH_CALLBACK, next);
  return withSafeNext(callback, next);
}
