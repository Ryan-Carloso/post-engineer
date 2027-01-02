import 'server-only';

import { createHash } from 'node:crypto';

function serverPart(host: string): string {
  return createHash('sha256').update(host).digest('hex').slice(0, 32);
}

export function mastodonRedirectUri(base: string, host: string): string {
  const url = new URL(base);
  const path = url.pathname.endsWith('/') ? url.pathname.slice(0, -1) : url.pathname;
  url.pathname = `${path}/${serverPart(host)}`;
  return url.toString();
}

function issuedBy(issuer: string, host: string): boolean {
  if (!URL.canParse(issuer)) return false;
  const url = new URL(issuer);
  return url.protocol === 'https:' && url.host === host;
}

export function cameFromMastodonServer(callbackUrl: string, flow: { host: string; redirectUri: string }): boolean {
  const callback = new URL(callbackUrl);
  if (callback.pathname !== new URL(flow.redirectUri).pathname) return false;
  const issuer = callback.searchParams.get('iss');
  return issuer === null || issuedBy(issuer, flow.host);
}
