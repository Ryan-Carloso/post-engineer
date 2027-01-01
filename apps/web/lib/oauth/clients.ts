import 'server-only';

import { lookup as dnsLookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';

import {
  DCR_MAX_BODY_BYTES,
  DCR_MAX_CLIENT_NAME_LENGTH,
  DCR_MAX_REDIRECT_URIS,
  DCR_MAX_REDIRECT_URI_LENGTH,
} from '@/lib/oauth/dcr-limits';
import { requestPinned } from '@/lib/ssrf/pinned-request';
import { isPublicIp } from '@/lib/ssrf/public-ip';
import { resolvePublicHost } from '@/lib/ssrf/resolve-public-host';
import { redirectUriAllowed } from './redirect-uri';

interface ValidDcrMetadata {
  ok: true;
  redirectUris: string[];
  clientName: string;
}

interface InvalidMetadata {
  ok: false;
  error: string;
}

export type DcrValidation = ValidDcrMetadata | InvalidMetadata;

function invalid(error: string): InvalidMetadata {
  return { ok: false, error };
}

function validateRedirectUris(value: unknown): { ok: true; redirectUris: string[] } | InvalidMetadata {
  if (!Array.isArray(value) || value.length === 0) {
    return invalid('redirect_uris must be a non-empty array.');
  }
  if (value.length > DCR_MAX_REDIRECT_URIS) {
    return invalid(`redirect_uris must contain at most ${DCR_MAX_REDIRECT_URIS} entries.`);
  }
  const redirectUris: string[] = [];
  for (const entry of value) {
    if (typeof entry === 'string' && entry.length > DCR_MAX_REDIRECT_URI_LENGTH) {
      return invalid(
        `Each redirect_uri must be at most ${DCR_MAX_REDIRECT_URI_LENGTH} characters.`,
      );
    }
    if (typeof entry !== 'string' || !redirectUriAllowed(entry)) {
      return invalid(
        'Each redirect_uri must be https (or http on localhost) without fragment.',
      );
    }
    redirectUris.push(entry);
  }
  return { ok: true, redirectUris };
}

export function validateDcrMetadata(body: unknown): DcrValidation {
  if (typeof body !== 'object' || body === null) {
    return invalid('Request body must be a JSON object.');
  }
  const record = body as Record<string, unknown>;
  const { redirect_uris: redirectUris, client_name: clientName } = record;

  const uris = validateRedirectUris(redirectUris);
  if (!uris.ok) return uris;

  let name = 'MCP client';
  if (clientName !== undefined && clientName !== null) {
    if (typeof clientName !== 'string' || clientName.trim().length === 0) {
      return invalid('client_name must be a non-empty string.');
    }
    name = clientName.trim();
    if (name.length > DCR_MAX_CLIENT_NAME_LENGTH) {
      return invalid(`client_name must be at most ${DCR_MAX_CLIENT_NAME_LENGTH} characters.`);
    }
  }

  return { ok: true, redirectUris: uris.redirectUris, clientName: name };
}

export function isCimdClientId(clientId: string): boolean {
  if (typeof clientId !== 'string' || clientId.length === 0) return false;
  try {
    return new URL(clientId).protocol === 'https:';
  } catch {
    return false;
  }
}

export interface CimdDocument {
  redirect_uris: string[];
}

type DnsLookup = (hostname: string) => Promise<LookupAddress[]>;

const defaultLookup: DnsLookup = (hostname) =>
  dnsLookup(hostname, { all: true });

const CIMD_FETCH_TIMEOUT_MS = 8000;
const CIMD_MAX_BYTES = 2 * DCR_MAX_BODY_BYTES;

export function isBlockedIpAddress(address: string): boolean {
  return !isPublicIp(address);
}

export async function fetchCimdDocument(
  clientId: string,
  lookupImpl: DnsLookup = defaultLookup,
): Promise<CimdDocument | null> {
  let parsed: URL;
  try {
    parsed = new URL(clientId);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.hash) return null;
  if (parsed.port && parsed.port !== '443') return null;

  const safety = await resolvePublicHost(parsed.hostname, (hostname) => lookupImpl(hostname));
  if (!safety.ok) return null;

  const fetchUrl = parsed.toString();
  let response: Response;
  try {
    response = await requestPinned(fetchUrl, safety.addresses, {
      headers: { Accept: 'application/json' },
      timeoutMs: CIMD_FETCH_TIMEOUT_MS,
      maxBytes: CIMD_MAX_BYTES,
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;

  let body: unknown;
  try {
    body = (await response.json()) as unknown;
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null) return null;
  const uris = validateRedirectUris((body as Record<string, unknown>).redirect_uris);
  return uris.ok ? { redirect_uris: uris.redirectUris } : null;
}
