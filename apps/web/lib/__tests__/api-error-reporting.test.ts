import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('@/lib/posthog-server', () => ({
  getPostHogServer: vi.fn(),
}));

vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));

import { getPostHogServer } from '@/lib/posthog-server';
import { rememberResolvedSessionUser } from '@/lib/session-user-cache';
import { requireSupabaseSession } from '@/lib/request-auth';
import { markWebSessionRejection } from '@/lib/web-session-rejection';
import { logger } from '@/lib/logger';
import {
  withApiErrorReporting,
  attachApiErrorProperties,
  markApiErrorReported,
  resolveReportingUserId,
} from '@/lib/api-error-reporting';

const mockGetPostHogServer = vi.mocked(getPostHogServer);

function fakeClient() {
  return {
    capture: vi.fn(),
    captureAs: vi.fn(),
    captureException: vi.fn(),
    captureExceptionAs: vi.fn(),
  };
}

let client: ReturnType<typeof fakeClient>;

function getRequest(path = 'http://localhost/api/test', method = 'GET'): NextRequest {
  return new NextRequest(path, { method });
}

beforeEach(() => {
  client = fakeClient();
  mockGetPostHogServer.mockReturnValue(client);
  vi.stubEnv('NODE_ENV', 'production');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('withApiErrorReporting', () => {
  it('reports a 2xx as a server_success event (never an $exception)', async () => {
    const handler = vi.fn(async (_req: NextRequest) => NextResponse.json({ ok: true }));
    const wrapped = withApiErrorReporting('GET /api/test', handler);

    const req = getRequest();
    const res = await wrapped(req);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(handler).toHaveBeenCalledWith(req);
    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [event, properties] = client.capture.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(event).toBe('server_success');
    expect(properties).toMatchObject({ route: 'GET /api/test', status: 200 });
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('merges attached properties into the 2xx success event', async () => {
    const response = NextResponse.json({ ok: true });
    attachApiErrorProperties(response, { schedule_id: 's-1', refundedTokens: 6 });
    const wrapped = withApiErrorReporting('DELETE /api/schedule', async () => response);

    const res = await wrapped(getRequest('http://localhost/api/schedule', 'DELETE'));

    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [event, properties] = client.capture.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(event).toBe('schedule_deleted');
    expect(properties).toMatchObject({
      route: 'DELETE /api/schedule',
      status: 200,
      schedule_id: 's-1',
      refundedTokens: 6,
    });
  });

  it('does not leak attached properties to a different response', async () => {
    const withProps = NextResponse.json({ ok: true });
    attachApiErrorProperties(withProps, { schedule_id: 's-1' });
    const wrapped = withApiErrorReporting('GET /api/test', async () => NextResponse.json({ ok: true }));

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [, properties] = client.capture.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(properties).not.toHaveProperty('schedule_id');
  });

  it.each([201, 204])('reports a %i as a server_success event', async (status) => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => new NextResponse(null, { status }) as NextResponse,
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(status);
    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [event, properties] = client.capture.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(event).toBe('server_success');
    expect(properties).toMatchObject({ route: 'GET /api/test', status });
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('attributes a 2xx to the user (distinct_id) when getUserId resolves', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ ok: true }),
      { getUserId: async () => 'user-123' },
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.captureAs).toHaveBeenCalledTimes(1));
    const [distinctId, event, properties] = client.captureAs.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>,
    ];
    expect(distinctId).toBe('user-123');
    expect(event).toBe('server_success');
    expect(properties).toMatchObject({ user_id: 'user-123', status: 200 });
    expect(client.capture).not.toHaveBeenCalled();
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('omits the user id from a 2xx when the route did not opt in via getUserId', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ ok: true }),
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [event, properties] = client.capture.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(event).toBe('server_success');
    expect(properties).not.toHaveProperty('user_id');
    expect(properties).not.toHaveProperty('userId');
  });

  it.each([301, 304])('does not report a %i redirect', async (status) => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => new NextResponse(null, { status }) as NextResponse,
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(status);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(client.capture).not.toHaveBeenCalled();
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('reports a 2xx outside production (tag-and-send: dev events validate the pipeline daily)', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ ok: true }),
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [event] = client.capture.mock.calls[0] as [string, Record<string, unknown>];
    expect(event).toBe('server_success');
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it.each([400, 402, 404, 422, 429])(
    'reports a %i response as a server_warning (never an $exception)',
    async (status) => {
      const wrapped = withApiErrorReporting(
        'GET /api/test',
        async () =>
          NextResponse.json({ error: 'nope', code: 'BAD_INPUT' }, { status }),
      );

      const res = await wrapped(getRequest());

      expect(res.status).toBe(status);
      await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
      const [event, properties] = client.capture.mock.calls[0] as [
        string,
        Record<string, unknown>,
      ];
      expect(event).toBe('server_warning');
      expect(properties).toMatchObject({
        route: 'GET /api/test',
        status,
        code: 'BAD_INPUT',
      });
      expect(client.captureException).not.toHaveBeenCalled();
      expect(await res.json()).toMatchObject({ code: 'BAD_INPUT' });
    },
  );

  it.each([403])(
    'reports a %i auth failure as a server_warning (never an $exception)',
    async (status) => {
      const wrapped = withApiErrorReporting(
        'GET /api/test',
        async () => NextResponse.json({ error: 'nope', code: 'UNAUTHORIZED' }, { status }),
      );

      const res = await wrapped(getRequest());

      expect(res.status).toBe(status);
      await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
      const [event, properties] = client.capture.mock.calls[0] as [
        string,
        Record<string, unknown>,
      ];
      expect(event).toBe('server_warning');
      expect(properties).toMatchObject({
        route: 'GET /api/test',
        status,
        code: 'UNAUTHORIZED',
      });
      expect(client.captureException).not.toHaveBeenCalled();
    },
  );

  it('records nothing for a 401 response when anonymous', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ error: 'nope', code: 'UNAUTHORIZED' }, { status: 401 }),
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(401);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(client.capture).not.toHaveBeenCalled();
    expect(client.captureAs).not.toHaveBeenCalled();
    expect(client.captureException).not.toHaveBeenCalled();
    expect(client.captureExceptionAs).not.toHaveBeenCalled();
  });

  it('records nothing for a 401 response when getUserId resolves', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ error: 'nope', code: 'UNAUTHORIZED' }, { status: 401 }),
      { getUserId: async () => 'user-123' },
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(401);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(client.capture).not.toHaveBeenCalled();
    expect(client.captureAs).not.toHaveBeenCalled();
    expect(client.captureException).not.toHaveBeenCalled();
    expect(client.captureExceptionAs).not.toHaveBeenCalled();
  });

  it('scrubs absolute paths out of attached free-text properties on a 4xx warning', async () => {
    const response = NextResponse.json({ error: 'nope', code: 'BAD_INPUT' }, { status: 400 });
    attachApiErrorProperties(response, {
      detail: 'read /var/lib/post-engineer/secrets.txt failed',
    });
    const wrapped = withApiErrorReporting('GET /api/test', async () => response);

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [, properties] = client.capture.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(properties.detail).toBe('read <path>/secrets.txt failed');
    expect(properties.route).toBe('GET /api/test');
  });

  it('keeps an attached route literal verbatim while scrubbing sibling free text', async () => {
    const response = NextResponse.json({ error: 'nope', code: 'BAD_INPUT' }, { status: 400 });
    attachApiErrorProperties(response, {
      route: 'POST /api/persona',
      detail: 'read /var/lib/post-engineer/secrets.txt failed',
    });
    const wrapped = withApiErrorReporting('GET /api/test', async () => response);

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [, properties] = client.capture.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(properties.route).toBe('POST /api/persona');
    expect(properties.detail).toBe('read <path>/secrets.txt failed');
  });

  it('caps long attached free text on a 4xx warning', async () => {
    const response = NextResponse.json({ error: 'nope', code: 'BAD_INPUT' }, { status: 400 });
    attachApiErrorProperties(response, { detail: 'x'.repeat(600) });
    const wrapped = withApiErrorReporting('GET /api/test', async () => response);

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [, properties] = client.capture.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(properties.detail).toBe(`${'x'.repeat(248)}\n…\n${'x'.repeat(249)}`);
  });

  it('scrubs free text inside nested attached properties on a 4xx warning', async () => {
    const response = NextResponse.json({ error: 'nope', code: 'BAD_INPUT' }, { status: 400 });
    attachApiErrorProperties(response, {
      tags: ['read /var/lib/post-engineer/a.txt failed', 'clean'],
      nested: { detail: 'read /etc/post-engineer/b.txt failed', count: 3 },
    });
    const wrapped = withApiErrorReporting('GET /api/test', async () => response);

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [, properties] = client.capture.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(properties.tags).toEqual(['read <path>/a.txt failed', 'clean']);
    expect(properties.nested).toEqual({ detail: 'read <path>/b.txt failed', count: 3 });
  });

  it('reports a 500 response via captureException with route, status and code', async () => {
    const wrapped = withApiErrorReporting(
      'POST /api/videos/generate-and-schedule',
      async () =>
        NextResponse.json(
          { success: false, error: 'Something went wrong.', code: 'INTERNAL_ERROR' },
          { status: 500 },
        ),
    );

    const res = await wrapped(
      getRequest('http://localhost/api/videos/generate-and-schedule', 'POST'),
    );

    expect(res.status).toBe(500);
    await vi.waitFor(() => expect(client.captureException).toHaveBeenCalledTimes(1));

    const [error, properties] = client.captureException.mock.calls[0] as [
      Error,
      Record<string, unknown>,
    ];
    expect(error).toBeInstanceOf(Error);
    expect(properties).toMatchObject({
      route: 'POST /api/videos/generate-and-schedule',
      status: 500,
      code: 'INTERNAL_ERROR',
    });
    expect(properties).toMatchObject({
      $exception_message: '[POST /api/videos/generate-and-schedule] 500 INTERNAL_ERROR',
      $exception_type: 'Error',
    });
    expect(error.message).toBe('[POST /api/videos/generate-and-schedule] 500 INTERNAL_ERROR');
    expect(await res.json()).toMatchObject({
      success: false,
      code: 'INTERNAL_ERROR',
    });
  });

  it('scrubs a body-controlled code carrying an absolute path on a 5xx $exception', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () =>
        NextResponse.json(
          { error: 'x', code: '/etc/post-engineer/config.json' },
          { status: 500 },
        ),
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.captureException).toHaveBeenCalledTimes(1));
    const [error, properties] = client.captureException.mock.calls[0] as [
      Error,
      Record<string, unknown>,
    ];
    expect(error.message).toBe('[GET /api/test] 500 <path>/config.json');
    expect(properties).toMatchObject({
      code: '<path>/config.json',
      $exception_message: '[GET /api/test] 500 <path>/config.json',
    });
  });

  it('reports 5xx other than 500 (e.g. 502, 503)', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/health',
      async () => NextResponse.json({ status: 'error' }, { status: 503 }),
    );

    const res = await wrapped(getRequest('http://localhost/api/health'));

    expect(res.status).toBe(503);
    await vi.waitFor(() => expect(client.captureException).toHaveBeenCalledTimes(1));
    const [, properties] = client.captureException.mock.calls[0] as [
      Error,
      Record<string, unknown>,
    ];
    expect(properties).toMatchObject({ route: 'GET /api/health', status: 503 });
  });

  it('reports a 500 with a non-JSON body (no code extracted, still reported)', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => new NextResponse('boom', { status: 500 }) as NextResponse,
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(500);
    await vi.waitFor(() => expect(client.captureException).toHaveBeenCalledTimes(1));
    const [, properties] = client.captureException.mock.calls[0] as [
      Error,
      Record<string, unknown>,
    ];
    expect(properties).toMatchObject({ route: 'GET /api/test', status: 500 });
    expect(properties).not.toHaveProperty('code');
  });

  it.each(['"just a string"', '[1,2]', 'null'])(
    'reports a 500 with a JSON non-object body %s (no code extracted)',
    async (jsonBody) => {
      const wrapped = withApiErrorReporting(
        'GET /api/test',
        async () =>
          new NextResponse(jsonBody, {
            status: 500,
            headers: { 'content-type': 'application/json' },
          }) as NextResponse,
      );

      const res = await wrapped(getRequest());

      expect(res.status).toBe(500);
      await vi.waitFor(() => expect(client.captureException).toHaveBeenCalledTimes(1));
      const [, properties] = client.captureException.mock.calls[0] as [
        Error,
        Record<string, unknown>,
      ];
      expect(properties).toMatchObject({ route: 'GET /api/test', status: 500 });
      expect(properties).not.toHaveProperty('code');
    },
  );

  it('lets a thrown handler error propagate without reporting (onRequestError owns those)', async () => {
    const boom = new Error('boom');
    const wrapped = withApiErrorReporting('GET /api/test', async () => {
      throw boom;
    });

    await expect(wrapped(getRequest())).rejects.toThrow('boom');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('passes extra args (route params context) through to the handler', async () => {
    const handler = vi.fn(
      async (_req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
        const { id } = await ctx.params;
        return NextResponse.json({ id });
      },
    );
    const wrapped = withApiErrorReporting('DELETE /api/api-keys/[id]', handler);

    const res = await wrapped(getRequest(), { params: Promise.resolve({ id: 'k1' }) });

    expect(await res.json()).toEqual({ id: 'k1' });
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('skips responses already reported by apiErrorResponse (no double $exception)', async () => {
    const alreadyReported = NextResponse.json(
      { success: false, error: 'x', code: 'INTERNAL_ERROR' },
      { status: 500 },
    );
    markApiErrorReported(alreadyReported);
    const wrapped = withApiErrorReporting('GET /api/test', async () => alreadyReported);

    const res = await wrapped(getRequest());

    expect(res.status).toBe(500);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('skips a 4xx already reported by apiErrorResponse (no double server_warning)', async () => {
    const alreadyReported = NextResponse.json(
      { success: false, error: 'x', code: 'BAD_INPUT' },
      { status: 422 },
    );
    markApiErrorReported(alreadyReported);
    const wrapped = withApiErrorReporting('GET /api/test', async () => alreadyReported);

    const res = await wrapped(getRequest());

    expect(res.status).toBe(422);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(client.capture).not.toHaveBeenCalled();
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('reports a 5xx outside production (tag-and-send: dev events validate the pipeline daily)', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ error: 'x' }, { status: 500 }),
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(500);
    await vi.waitFor(() => expect(client.captureException).toHaveBeenCalledTimes(1));
  });

  it('warns on a 4xx outside production (tag-and-send: dev events validate the pipeline daily)', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ error: 'x' }, { status: 404 }),
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(404);
    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [event] = client.capture.mock.calls[0] as [string, Record<string, unknown>];
    expect(event).toBe('server_warning');
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('attributes a 4xx warning to the user (distinct_id) when getUserId resolves', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ error: 'x' }, { status: 404 }),
      { getUserId: async () => 'user-123' },
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.captureAs).toHaveBeenCalledTimes(1));
    const [distinctId, event, properties] = client.captureAs.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>,
    ];
    expect(distinctId).toBe('user-123');
    expect(event).toBe('server_warning');
    expect(properties).toMatchObject({ user_id: 'user-123', status: 404 });
    expect(client.capture).not.toHaveBeenCalled();
  });

  it('includes the errorId from a 4xx body for correlation', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () =>
        NextResponse.json({ success: false, error: 'x', errorId: 'log-456' }, { status: 400 }),
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [event, properties] = client.capture.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(event).toBe('server_warning');
    expect(properties).toMatchObject({ errorId: 'log-456' });
  });

  it('returns the response untouched when PostHog is unconfigured (null client)', async () => {
    mockGetPostHogServer.mockReturnValue(null);
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ error: 'x' }, { status: 500 }),
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'x' });
  });

  it('returns the response untouched when the PostHog client throws', async () => {
    mockGetPostHogServer.mockImplementation(() => {
      throw new Error('posthog exploded');
    });
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ error: 'x' }, { status: 500 }),
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'x' });
  });

  it('attributes a 5xx $exception to the user (distinct_id) when getUserId resolves', async () => {
    const wrapped = withApiErrorReporting('GET /api/test', async () => NextResponse.json({ error: 'x' }, { status: 500 }), {
      getUserId: async () => 'user-123',
    });

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.captureExceptionAs).toHaveBeenCalledTimes(1));
    const [distinctId, , properties] = client.captureExceptionAs.mock.calls[0] as [
      string,
      Error,
      Record<string, unknown>,
    ];
    expect(distinctId).toBe('user-123');
    expect(properties).toMatchObject({ user_id: 'user-123' });
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('reports a 5xx under the shared identity when the route did not opt in via getUserId', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ error: 'x' }, { status: 500 }),
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.captureException).toHaveBeenCalledTimes(1));
    expect(client.captureExceptionAs).not.toHaveBeenCalled();
  });

  it('still reports when getUserId throws (user id is best-effort)', async () => {
    const wrapped = withApiErrorReporting('GET /api/test', async () => NextResponse.json({ error: 'x' }, { status: 500 }), {
      getUserId: () => {
        throw new Error('auth exploded');
      },
    });

    const res = await wrapped(getRequest());

    expect(res.status).toBe(500);
    await vi.waitFor(() => expect(client.captureException).toHaveBeenCalledTimes(1));
    const [, properties] = client.captureException.mock.calls[0] as [
      Error,
      Record<string, unknown>,
    ];
    expect(properties).not.toHaveProperty('user_id');
    expect(properties).not.toHaveProperty('userId');
  });

  it('reports a 500 from a zero-arg handler without crashing on the missing request', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/health',
      async () => NextResponse.json({ status: 'error' }, { status: 500 }),
      { getUserId: async () => 'user-123' },
    );

    const res = await wrapped();

    expect(res.status).toBe(500);
    await vi.waitFor(() => expect(client.captureException).toHaveBeenCalledTimes(1));
    const [, properties] = client.captureException.mock.calls[0] as [
      Error,
      Record<string, unknown>,
    ];
    expect(properties).toMatchObject({ route: 'GET /api/health', status: 500 });
    expect(properties).not.toHaveProperty('user_id');
    expect(properties).not.toHaveProperty('userId');
  });

  it('includes the errorId from the body for correlation', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () =>
        NextResponse.json({ success: false, error: 'x', errorId: 'log-123' }, { status: 500 }),
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.captureException).toHaveBeenCalledTimes(1));
    const [, properties] = client.captureException.mock.calls[0] as [
      Error,
      Record<string, unknown>,
    ];
    expect(properties).toMatchObject({ errorId: 'log-123' });
  });
});

describe('withApiErrorReporting reportSuccess opt-out', () => {
  it('suppresses the 2xx success event when reportSuccess is false', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/schedule/status',
      async () => NextResponse.json({ status: 'processing' }),
      { reportSuccess: false },
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'processing' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(client.capture).not.toHaveBeenCalled();
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('still emits the 2xx success event when reportSuccess is explicitly true', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ ok: true }),
      { reportSuccess: true },
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [event] = client.capture.mock.calls[0] as [string];
    expect(event).toBe('server_success');
  });

  it('still reports a 4xx warning when reportSuccess is false', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/schedule/status',
      async () => NextResponse.json({ error: 'nope' }, { status: 404 }),
      { reportSuccess: false },
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(404);
    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [event] = client.capture.mock.calls[0] as [string];
    expect(event).toBe('schedule_status_fetched_rejected');
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('still reports a 5xx via $exception when reportSuccess is false', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/schedule/status',
      async () => NextResponse.json({ error: 'boom' }, { status: 500 }),
      { reportSuccess: false },
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(500);
    await vi.waitFor(() => expect(client.captureException).toHaveBeenCalledTimes(1));
  });
});

describe('withApiErrorReporting semantic event names', () => {
  it('emits the semantic name (not server_success) for a 2xx on a mapped route', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/schedule',
      async () => NextResponse.json({ transactions: [] }),
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [event, properties] = client.capture.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(event).toBe('schedule_fetched');
    expect(properties).toMatchObject({
      route: 'GET /api/schedule',
      status: 200,
    });
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('emits the semantic name + _rejected (not server_warning) for a 4xx on a mapped route', async () => {
    const wrapped = withApiErrorReporting(
      'POST /api/persona',
      async () => NextResponse.json({ error: 'bad input' }, { status: 400 }),
    );

    const res = await wrapped(getRequest());

    expect(res.status).toBe(400);
    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [event, properties] = client.capture.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(event).toBe('persona_created_rejected');
    expect(properties).toMatchObject({ route: 'POST /api/persona', status: 400 });
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it('wrapper-reported 4xx (leaveReportingToWrapper): exactly one event with code and attached properties (#353), never a second logger.warn event', async () => {
    expect.assertions(9);
    const { apiErrorResponse } = await import('@/lib/api-error');
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => 'spy-log-id');
    const handler = () =>
      apiErrorResponse(400, 'Unknown voice "energetic". Not a house voice.', {
        route: 'POST /api/persona',
        code: 'UNKNOWN_VOICE',
        logMessage: 'Unknown voice',
        metadata: { voice: 'energetic' },
        leaveReportingToWrapper: true,
      });
    const wrapped = withApiErrorReporting('POST /api/persona', handler, {
      getUserId: resolveReportingUserId,
    });

    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: 'user-uuid-1' },
    } as never);
    const res = await wrapped(getRequest('http://localhost/api/persona', 'POST'));

    expect(res.status).toBe(400);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(
      '%s',
      '[POST /api/persona] 400 Unknown voice',
      expect.objectContaining({ voice: 'energetic' }),
    );
    await vi.waitFor(() => expect(client.captureAs).toHaveBeenCalledTimes(1));
    const [userId, event, properties] = client.captureAs.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>,
    ];
    expect(userId).toBe('user-uuid-1');
    expect(event).toBe('persona_created_rejected');
    expect(properties).toMatchObject({
      code: 'UNKNOWN_VOICE',
      voice: 'energetic',
      route: 'POST /api/persona',
      status: 400,
    });
    expect(client.capture).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('falls back to server_success for a 2xx on an unmapped label (telemetry never breaks)', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/not-in-the-table',
      async () => NextResponse.json({ ok: true }),
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [event] = client.capture.mock.calls[0] as [string];
    expect(event).toBe('server_success');
  });

  it('falls back to server_warning for a 4xx on an unmapped label (telemetry never breaks)', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/not-in-the-table',
      async () => NextResponse.json({ error: 'x' }, { status: 404 }),
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.capture).toHaveBeenCalledTimes(1));
    const [event] = client.capture.mock.calls[0] as [string];
    expect(event).toBe('server_warning');
  });
});

describe('resolveReportingUserId', () => {
  const mockRequireSupabaseSession = vi.mocked(requireSupabaseSession);

  it('returns the stable auth user id from a session', async () => {
    mockRequireSupabaseSession.mockResolvedValue({
      auth: { userId: 'user-123', accessToken: 'tok' },
      error: null,
    });

    await expect(resolveReportingUserId(getRequest())).resolves.toEqual({ userId: 'user-123' });
  });

  it('returns the user id for personal API-key callers', async () => {
    mockRequireSupabaseSession.mockResolvedValue({
      auth: { userId: 'user-456', accessToken: 'key', isApiKey: true },
      error: null,
    });

    await expect(resolveReportingUserId(getRequest())).resolves.toEqual({ userId: 'user-456' });
  });

  it('returns the display name from the session auth when present', async () => {
    mockRequireSupabaseSession.mockResolvedValue({
      auth: { userId: 'user-123', accessToken: 'tok', displayName: 'Ryan' },
      error: null,
    });

    await expect(resolveReportingUserId(getRequest())).resolves.toEqual({
      userId: 'user-123',
      displayName: 'Ryan',
    });
  });

  it('returns undefined when there is no session', async () => {
    mockRequireSupabaseSession.mockResolvedValue({
      auth: null,
      error: new NextResponse(null, { status: 401 }),
    });

    await expect(resolveReportingUserId(getRequest())).resolves.toBeUndefined();
  });

  it('returns undefined without resolving a bearer credential after a web-session rejection', async () => {
    const request = getRequest();
    markWebSessionRejection(request);
    mockRequireSupabaseSession.mockClear();

    await expect(resolveReportingUserId(request)).resolves.toBeUndefined();
    expect(mockRequireSupabaseSession).not.toHaveBeenCalled();
  });

  it('reuses the user the handler already resolved instead of resolving again', async () => {
    const request = getRequest();
    rememberResolvedSessionUser(request, { userId: 'user-789', displayName: 'Ana' });

    await expect(resolveReportingUserId(request)).resolves.toEqual({
      userId: 'user-789',
      displayName: 'Ana',
    });
    expect(mockRequireSupabaseSession).not.toHaveBeenCalled();
  });

  it('returns undefined when the session lookup throws', async () => {
    mockRequireSupabaseSession.mockRejectedValue(new Error('db down'));

    await expect(resolveReportingUserId(getRequest())).resolves.toBeUndefined();
  });
});

describe('withApiErrorReporting display-name person property', () => {
  it('attaches the display name as a person property on a 2xx while the uuid stays the distinct_id', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ ok: true }),
      { getUserId: async () => ({ userId: 'user-123', displayName: 'Ryan' }) },
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.captureAs).toHaveBeenCalledTimes(1));
    const [distinctId, , properties] = client.captureAs.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>,
    ];
    expect(distinctId).toBe('user-123');
    expect(distinctId).not.toBe('Ryan');
    expect(properties).toMatchObject({ user_id: 'user-123', $set: { name: 'Ryan' } });
  });

  it('merges an attached $set into the display-name person property on a 2xx', async () => {
    const wrapped = withApiErrorReporting(
      'POST /api/persona',
      async () => {
        const response = NextResponse.json({ ok: true });
        attachApiErrorProperties(response, { personas_total: 3, $set: { personas_total: 3 } });
        return response;
      },
      { getUserId: async () => ({ userId: 'user-123', displayName: 'Ryan' }) },
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.captureAs).toHaveBeenCalledTimes(1));
    const [, event, properties] = client.captureAs.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>,
    ];
    expect(event).toBe('persona_created');
    expect(properties).toMatchObject({
      personas_total: 3,
      $set: { name: 'Ryan', personas_total: 3 },
    });
  });

  it('omits the person property on a 2xx when no display name is available', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ ok: true }),
      { getUserId: async () => ({ userId: 'user-123' }) },
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.captureAs).toHaveBeenCalledTimes(1));
    const [, , properties] = client.captureAs.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>,
    ];
    expect(properties).toMatchObject({ user_id: 'user-123' });
    expect(properties).not.toHaveProperty('$set');
  });

  it('attaches the display name as a person property on a 4xx warning', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ error: 'x' }, { status: 404 }),
      { getUserId: async () => ({ userId: 'user-123', displayName: 'Ryan' }) },
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.captureAs).toHaveBeenCalledTimes(1));
    const [distinctId, , properties] = client.captureAs.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>,
    ];
    expect(distinctId).toBe('user-123');
    expect(properties).toMatchObject({ $set: { name: 'Ryan' } });
  });

  it('attaches the display name as a person property on a 5xx $exception', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ error: 'x' }, { status: 500 }),
      { getUserId: async () => ({ userId: 'user-123', displayName: 'Ryan' }) },
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.captureExceptionAs).toHaveBeenCalledTimes(1));
    const [distinctId, , properties] = client.captureExceptionAs.mock.calls[0] as [
      string,
      Error,
      Record<string, unknown>,
    ];
    expect(distinctId).toBe('user-123');
    expect(properties).toMatchObject({ $set: { name: 'Ryan' } });
  });

  it('drops a blank display name instead of setting an empty person property', async () => {
    const wrapped = withApiErrorReporting(
      'GET /api/test',
      async () => NextResponse.json({ error: 'x' }, { status: 500 }),
      { getUserId: async () => ({ userId: 'user-123', displayName: '   ' }) },
    );

    await wrapped(getRequest());

    await vi.waitFor(() => expect(client.captureExceptionAs).toHaveBeenCalledTimes(1));
    const [, , properties] = client.captureExceptionAs.mock.calls[0] as [
      string,
      Error,
      Record<string, unknown>,
    ];
    expect(properties).not.toHaveProperty('$set');
  });
});
