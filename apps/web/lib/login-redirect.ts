import { isOwnVercelPreviewHost } from '@/lib/vercel-preview-host';
import { isSafeNextPath } from '@/lib/safe-next-path';

export const PROD_AUTH_CALLBACK = 'https://post-engineer.com/auth/callback';

export const safeNext = (value: string | null): string | null => (isSafeNextPath(value) ? value : null);

function authRelayUrl(value: string | undefined = process.env.NEXT_PUBLIC_AUTH_RELAY_URL): string | null {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username !== '' || url.password !== '') return null;
  const path = stripTrailingSlashes(url.pathname);
  return `${url.origin}${path}${url.search}`;
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charAt(end - 1) === '/') end -= 1;
  return value.slice(0, end);
}

export function shouldShowOAuthDebug(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || isOwnVercelPreviewHost(hostname);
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

export function resolveLoginRedirectUrl(
  hostname: string,
  origin: string,
  next: string | null,
  relayUrl: string | null = authRelayUrl(),
): string {
  if (isOwnVercelPreviewHost(hostname)) {
    const previewCallback = `${origin}/auth/callback`;
    return `${PROD_AUTH_CALLBACK}?next=${encodeURIComponent(previewCallback)}`;
  }
  const callback = callbackFor(origin);
  if (callback === null) return withSafeNext(PROD_AUTH_CALLBACK, next);
  if (isLoopbackHost(hostname)) {
    const relay = relayUrl === null ? null : authRelayUrl(relayUrl);
    if (relay !== null) return `${relay}?next=${encodeURIComponent(callback)}`;
    return withSafeNext(callback, next);
  }
  return withSafeNext(callback, next);
}
