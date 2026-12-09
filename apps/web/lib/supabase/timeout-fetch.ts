import 'server-only';

import { outboundFetch } from '@/lib/outbound-fetch';

const SUPABASE_REQUEST_TIMEOUT_MS = 15_000;
const SUPABASE_STORAGE_OBJECT_TIMEOUT_MS = 120_000;

export function supabaseTimeoutFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  const timeoutMs = url.includes('/storage/v1/object')
    ? SUPABASE_STORAGE_OBJECT_TIMEOUT_MS
    : SUPABASE_REQUEST_TIMEOUT_MS;
  return outboundFetch(input, init, timeoutMs);
}
