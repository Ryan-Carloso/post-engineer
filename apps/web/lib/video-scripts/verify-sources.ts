import 'server-only';

import { lookup as dnsLookup } from 'node:dns/promises';

import type { VideoScriptSource } from '@/lib/contracts/video-scripts';
import { PinnedResponseTooLargeError, requestPinned } from '@/lib/ssrf/pinned-request';
import { resolvePublicHost, type PublicHostLookup } from '@/lib/ssrf/resolve-public-host';

export const SOURCE_FETCH_TIMEOUT_MS = 8_000;
export const SOURCE_MAX_BYTES = 2_000_000;

export type SourceFailureReason =
  | 'not_public'
  | 'unreachable'
  | 'redirected'
  | 'http_status'
  | 'not_text'
  | 'too_large'
  | 'excerpt_not_found';

export type SourcesCheck = { ok: true } | { ok: false; index: number; reason: SourceFailureReason };

export interface SourceVerifierDeps {
  lookup: PublicHostLookup;
  request: typeof requestPinned;
}

const defaultDeps: SourceVerifierDeps = {
  lookup: (hostname, options) => dnsLookup(hostname, options),
  request: requestPinned,
};

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  ndash: '-',
  mdash: '-',
  hellip: '...',
};

function decodeEntity(entity: string, body: string): string {
  if (body.startsWith('#x') || body.startsWith('#X')) {
    const code = Number.parseInt(body.slice(2), 16);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  }
  if (body.startsWith('#')) {
    const code = Number.parseInt(body.slice(1), 10);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  }
  return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
}

export function normalizeSourceText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/…/g, '...')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function pageText(html: string): string {
  const withoutBlocks = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const withoutTags = withoutBlocks.replace(/<[^>]*>/g, ' ');
  return withoutTags.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (entity, body: string) => decodeEntity(entity, body));
}

function isTextContent(contentType: string | null): boolean {
  if (contentType === null) return false;
  const type = contentType.split(';')[0].trim().toLowerCase();
  return type === 'text/html' || type === 'text/plain' || type === 'application/xhtml+xml';
}

async function checkSource(source: VideoScriptSource, deps: SourceVerifierDeps): Promise<SourceFailureReason | null> {
  const url = new URL(source.url);
  if (url.port !== '' && url.port !== '443') return 'not_public';
  const host = await resolvePublicHost(url.hostname, deps.lookup);
  if (!host.ok) return host.reason === 'unresolved' ? 'unreachable' : 'not_public';
  let response: Response;
  try {
    response = await deps.request(url.toString(), host.addresses, {
      headers: { Accept: 'text/html, text/plain;q=0.9', 'Accept-Encoding': 'identity' },
      timeoutMs: SOURCE_FETCH_TIMEOUT_MS,
      maxBytes: SOURCE_MAX_BYTES,
    });
  } catch (error) {
    if (error instanceof PinnedResponseTooLargeError) return 'too_large';
    return 'unreachable';
  }
  if (response.status === 413) return 'too_large';
  if (response.status >= 300 && response.status < 400) return 'redirected';
  if (response.status !== 200) return 'http_status';
  if (!isTextContent(response.headers.get('content-type'))) return 'not_text';
  const text = normalizeSourceText(pageText(await response.text()));
  return text.includes(normalizeSourceText(source.excerpt)) ? null : 'excerpt_not_found';
}

export async function verifySources(
  sources: readonly VideoScriptSource[],
  deps: SourceVerifierDeps = defaultDeps,
): Promise<SourcesCheck> {
  if (sources.length === 0) return { ok: false, index: 0, reason: 'excerpt_not_found' };
  const reasons = await Promise.all(sources.map((source) => checkSource(source, deps)));
  const index = reasons.findIndex((reason) => reason !== null);
  if (index === -1) return { ok: true };
  const reason = reasons[index];
  return reason === null ? { ok: true } : { ok: false, index, reason };
}
