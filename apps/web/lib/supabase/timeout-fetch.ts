import 'server-only';

import { outboundFetch } from '@/lib/outbound-fetch';

const SUPABASE_REQUEST_TIMEOUT_MS = 15_000;
const SUPABASE_STORAGE_TRANSFER_TIMEOUT_MS = 120_000;
const SUPABASE_STORAGE_UPLOAD_TIMEOUT_MS = 10 * 60 * 1000;

const STORAGE_METADATA_PATHS = [
  '/storage/v1/object/list/',
  '/storage/v1/object/upload/sign/',
  '/storage/v1/object/sign/',
  '/storage/v1/object/move',
  '/storage/v1/object/copy',
];

function isMetadataPath(url: string): boolean {
  return STORAGE_METADATA_PATHS.some((path) => url.includes(path));
}

function timeoutFor(url: string, method: string): number {
  if (!url.includes('/storage/v1/object')) return SUPABASE_REQUEST_TIMEOUT_MS;
  const upper = method.toUpperCase();
  if (upper === 'GET' || upper === 'HEAD' || upper === 'DELETE') {
    return SUPABASE_STORAGE_TRANSFER_TIMEOUT_MS;
  }
  if (upper === 'POST' && isMetadataPath(url)) return SUPABASE_REQUEST_TIMEOUT_MS;
  return SUPABASE_STORAGE_UPLOAD_TIMEOUT_MS;
}

export function supabaseTimeoutFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
  return outboundFetch(input, init, timeoutFor(url, method));
}
