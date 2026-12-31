import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn(), requireWebSession: vi.fn() }));
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: vi.fn(async () => null),
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({})) }));

import { requireSupabaseSession, requireWebSession } from '@/lib/request-auth';

type Handler = (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response>;
type Check = 'requireSupabaseSession' | 'requireWebSession';

const checks = { requireSupabaseSession, requireWebSession };
const context = { params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }) };

const ROUTES: ReadonlyArray<readonly [string, Check, () => Promise<Record<string, unknown>>]> = [
  ['POST /api/account/connect-url', 'requireSupabaseSession', () => import('../account/connect-url/route')],
  ['POST /api/account/delete', 'requireWebSession', () => import('../account/delete/route')],
  ['POST /api/api-keys', 'requireSupabaseSession', () => import('../api-keys/route')],
  ['PATCH /api/api-keys/[id]', 'requireSupabaseSession', () => import('../api-keys/[id]/route')],
  ['DELETE /api/api-keys/[id]', 'requireSupabaseSession', () => import('../api-keys/[id]/route')],
  ['POST /api/bluesky-connect', 'requireWebSession', () => import('../bluesky-connect/route')],
  ['POST /api/devto-connect', 'requireWebSession', () => import('../devto-connect/route')],
  ['POST /api/ghost-connect', 'requireWebSession', () => import('../ghost-connect/route')],
  ['POST /api/hashnode-connect', 'requireWebSession', () => import('../hashnode-connect/route')],
  ['POST /api/mastodon-connect/start', 'requireSupabaseSession', () => import('../mastodon-connect/start/route')],
  ['POST /api/telegram-connect', 'requireWebSession', () => import('../telegram-connect/route')],
  ['POST /api/threespeak-connect', 'requireWebSession', () => import('../threespeak-connect/route')],
  ['POST /api/wordpress-connect', 'requireWebSession', () => import('../wordpress-connect/route')],
  ['POST /api/whop/connect', 'requireWebSession', () => import('../whop/connect/route')],
  ['POST /api/blogger-connect/select', 'requireSupabaseSession', () => import('../blogger-connect/select/route')],
  ['POST /api/tumblr-connect/select', 'requireSupabaseSession', () => import('../tumblr-connect/select/route')],
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe('routes that confirm the session with the auth server', () => {
  it.each(ROUTES)('%s refuses a session that ended', async (name, check, load) => {
    vi.mocked(checks[check]).mockResolvedValue({ auth: null, error: NextResponse.json({}, { status: 401 }) });
    const [method, path] = name.split(' ');
    const handler = (await load())[method] as Handler;
    const request = new NextRequest(`https://app.example${path}`, { method });
    const response = await handler(request, context);
    expect(response.status).toBe(401);
    expect(checks[check]).toHaveBeenCalledExactlyOnceWith(request, { confirmSession: true });
  });
});
