import { INTERNAL_CANCEL_URL, INTERNAL_SCHEDULE_URL, jsonResponse, parseScheduleBody, parseVersionParam } from './commands';
import type { WakeupEnv } from './cloudflare-types';
import { httpsOrigin, isValidKey } from './keys';
import { describeError, logError } from './log';
import { constantTimeEqual } from './signing';

const ROUTE_PREFIX = '/v1/wakeups/';

function decodeKey(encoded: string): string | null {
  try {
    return decodeURIComponent(encoded);
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }
}

function isAuthorized(request: Request, expectedToken: string): boolean {
  const header = request.headers.get('authorization');
  if (header === null || !header.startsWith('Bearer ')) return false;
  return constantTimeEqual(header.slice('Bearer '.length), expectedToken);
}

function configurationProblem(env: WakeupEnv): string | null {
  if (typeof env.WAKEUP_API_TOKEN !== 'string' || env.WAKEUP_API_TOKEN.length === 0) return 'WAKEUP_API_TOKEN is not set';
  if (typeof env.WAKEUP_SIGNING_SECRET !== 'string' || env.WAKEUP_SIGNING_SECRET.length === 0) return 'WAKEUP_SIGNING_SECRET is not set';
  try {
    httpsOrigin(env.VERCEL_ORIGIN);
  } catch (error) {
    return describeError(error);
  }
  return null;
}

function forward(env: WakeupEnv, key: string, url: string, payload: Record<string, unknown>): Promise<Response> {
  const stub = env.WAKEUP.get(env.WAKEUP.idFromName(key));
  return stub.fetch(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, ...payload }) }));
}

async function schedule(request: Request, env: WakeupEnv, key: string): Promise<Response> {
  const timing = parseScheduleBody(await request.text());
  if (timing === null) return jsonResponse(400, { error: 'body must be {"at": epoch ms integer, "version": non-negative integer}' });
  return forward(env, key, INTERNAL_SCHEDULE_URL, timing);
}

function cancel(url: URL, env: WakeupEnv, key: string): Promise<Response> | Response {
  const version = parseVersionParam(url.searchParams.get('version'));
  if (version === null) return jsonResponse(400, { error: 'version query parameter must be a non-negative integer' });
  return forward(env, key, INTERNAL_CANCEL_URL, { version });
}

export async function handleRequest(request: Request, env: WakeupEnv): Promise<Response> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith(ROUTE_PREFIX)) return jsonResponse(404, { error: 'not found' });
  if (request.method !== 'PUT' && request.method !== 'DELETE') return jsonResponse(405, { error: 'method not allowed' });
  const problem = configurationProblem(env);
  if (problem !== null) {
    logError('wakeup.config_invalid', { problem });
    return jsonResponse(500, { error: 'wakeup service is misconfigured' });
  }
  if (!isAuthorized(request, env.WAKEUP_API_TOKEN)) return jsonResponse(401, { error: 'unauthorized' });
  const key = decodeKey(url.pathname.slice(ROUTE_PREFIX.length));
  if (key === null || !isValidKey(key)) return jsonResponse(400, { error: 'invalid wakeup key' });
  if (request.method === 'PUT') return schedule(request, env, key);
  return cancel(url, env, key);
}
