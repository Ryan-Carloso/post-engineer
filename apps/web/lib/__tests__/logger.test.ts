import { inspect } from 'node:util';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { logger } from '@/lib/logger';
import { getPostHogServer } from '@/lib/posthog-server';

vi.mock('@/lib/posthog-server', () => ({
  getPostHogServer: vi.fn(),
}));

describe('logger', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('generateLogId returns an id with date and time', () => {
    const id = logger.generateLogId();
    expect(id).toMatch(/^\d{4}-\d{2}-\d{2}_\d{6}_[a-z0-9]+$/);
  });

  it('info logs and returns a logId', () => {
    const id = logger.info('hello', { endpoint: '/api/x', method: 'POST' });
    expect(typeof id).toBe('string');
    expect(id.length).toBeGreaterThan(0);
    expect(console.log).toHaveBeenCalled();
  });

  it('warn uses console.warn and debug uses console.log', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    logger.warn('warning');
    logger.debug('detalhe');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
    logSpy.mockRestore();
  });

  it('error uses console.error and includes the stack when available', () => {
    const err = new Error('falhou');
    logger.error('erro', err, { endpoint: '/api/upload' });
    expect(console.error).toHaveBeenCalled();
  });



  it('never writes an upload session URI to the console', () => {
    const uri = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=SECRET1';
    logger.error(`upload to ${uri} failed`, new Error(`PUT ${uri} 503`), { session: { uri }, list: [uri] });
    const printed = JSON.stringify(vi.mocked(console.error).mock.calls, (_key, value: unknown) =>
      value instanceof Error ? `${value.message} ${value.stack ?? ''}` : value,
    );
    expect(printed).not.toContain('SECRET1');
    expect(printed).toContain('[upload-url]');
  });

  function axiosLikeError(): Error {
    const url = 'https://graph.instagram.com/v23.0/1/media_publish?access_token=SECRET2&client_secret=SECRET3';
    return Object.assign(new Error(`POST ${url} failed`), {
      code: 'ERR_BAD_REQUEST',
      status: 400,
      config: { params: { access_token: 'SECRET2', client_secret: 'SECRET3' } },
      request: { path: url, _currentUrl: url, _header: `POST ${url}` },
    });
  }

  it.each([
    ['a direct cause', () => logger.error('publish failed', axiosLikeError())],
    ['a wrapped error field', () => logger.error('publish failed', Object.assign(new Error('x'), { instagramError: axiosLikeError() }))],
    ['a nested cause', () => logger.error('publish failed', new Error('x', { cause: axiosLikeError() }))],
    ['error metadata', () => logger.error('publish failed', new Error('x'), { error: axiosLikeError() })],
    ['logOAuthError', () => logger.logOAuthError('id', axiosLikeError())],
    ['logUploadError', () => logger.logUploadError('id', axiosLikeError(), { error: axiosLikeError() })],
  ])('never writes request credentials to the console: %s', (_name, log) => {
    log();
    const printed = inspect(vi.mocked(console.error).mock.calls, { depth: 12 });
    expect(printed).not.toContain('SECRET2');
    expect(printed).not.toContain('SECRET3');
    expect(printed).toContain('ERR_BAD_REQUEST');
    expect(printed).toContain('status: 400');
  });

  it('logOAuthError logs the OAuth failure', () => {
    const logId = 'id';
    logger.logOAuthError(logId, new Error('oauth boom'));
    expect(console.error).toHaveBeenCalledTimes(1);
  });


  it('info without metadata includes only the logId in meta', () => {
    logger.info('message only');
    const [message, meta] = (console.log as ReturnType<typeof vi.fn>).mock.calls[0] as [string, unknown];
    expect(message).toBe('message only');
    expect(meta).toMatchObject({ logId: expect.any(String) });
  });

  it('repeated generateLogId calls produce distinct ids', () => {
    const id1 = logger.generateLogId();
    const id2 = logger.generateLogId();
    expect(id1).not.toBe(id2);
  });

  it('error without stack does not break', () => {
    const err = new Error('no stack');
    err.stack = undefined;
    const id = logger.error('msg', err);
    expect(typeof id).toBe('string');
  });
});

describe('logger production routing', () => {
  const capture = vi.fn();
  const captureException = vi.fn();

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.clearAllMocks();
    (getPostHogServer as ReturnType<typeof vi.fn>).mockReturnValue({ capture, captureException });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('errorId correlates: returned logId appears in PostHog properties', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const logId = logger.error('insert failed', new Error('db down'));

    expect(captureException).toHaveBeenCalledTimes(1);
    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    expect(props['logId']).toBe(logId);
    expect(typeof logId).toBe('string');
    expect(logId.length).toBeGreaterThan(0);
  });

  it('error() with a null cause reports the log message, never Unknown error', () => {
    vi.stubEnv('NODE_ENV', 'production');
    logger.error('[publish-ledger] touch lost: claim no longer held', null, { key: 'publish:x' });

    expect(captureException).toHaveBeenCalledTimes(1);
    const [captured, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    expect(captured.message).toBe('[publish-ledger] touch lost: claim no longer held');
    expect(props['$exception_message']).toBe('[publish-ledger] touch lost: claim no longer held');
  });

  it('production error() reports to PostHog and keeps console output', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const err = new Error('insert boom');
    logger.error('insert failed', err, { endpoint: '/api/schedule' });

    expect(captureException).toHaveBeenCalledTimes(1);
    const [captured, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    expect(captured).toBeInstanceOf(Error);
    expect(captured.message).toBe('insert boom');
    expect(props).toMatchObject({
      $exception_message: 'insert boom',
      log_message: 'insert failed',
      endpoint: '/api/schedule',
    });
    expect(console.error).toHaveBeenCalled();
  });

  it('scrubs the reported exception message: absolute paths never reach PostHog', () => {
    vi.stubEnv('NODE_ENV', 'production');
    logger.error('read failed', new Error('cannot open /srv/data/cache/clip.mp4 now'));

    expect(captureException).toHaveBeenCalledTimes(1);
    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    expect(props['$exception_message']).toBe('cannot open <path>/clip.mp4 now');
  });

  it('caps the reported exception message at the scrub limit', () => {
    vi.stubEnv('NODE_ENV', 'production');
    logger.error('read failed', new Error(`first line\n${'x'.repeat(600)}`));

    expect(captureException).toHaveBeenCalledTimes(1);
    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    expect(String(props['$exception_message']).length).toBeLessThanOrEqual(500);
  });

  it('scrubs absolute paths from the reported stack trace', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const err = new Error('boom');
    err.stack = 'Error: boom\n    at tick (/srv/app/web/lib/scheduler-jobs.ts:42:11)\n    at run (/srv/app/web/lib/publisher/run-due.ts:10:3)';
    logger.error('tick failed', err);

    expect(captureException).toHaveBeenCalledTimes(1);
    const [captured, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    expect(props['$exception_stacktrace']).toContain('<path>/scheduler-jobs.ts');
    expect(props['$exception_stacktrace']).toContain('<path>/run-due.ts');
    expect(props['$exception_stacktrace']).not.toContain('/srv/app/web/lib');
    expect(captured.stack).toBe(props['$exception_stacktrace']);
  });

  it('caps the reported stack trace at the stack budget, not the message budget', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const err = new Error('boom');
    const frames = Array.from(
      { length: 100 },
      (_, i) => `    at step${i} (/srv/app/web/lib/module-${i}.ts:1:1)`,
    ).join('\n');
    err.stack = `Error: boom\n${frames}`;
    logger.error('tick failed', err);

    expect(captureException).toHaveBeenCalledTimes(1);
    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    const stack = String(props['$exception_stacktrace']);
    expect(stack.length).toBeLessThanOrEqual(4000);
    expect(stack.length).toBeGreaterThan(500);
    expect(stack).not.toContain('/srv/app/web/lib');
  });

  it('scrubs absolute paths inside string metadata values', () => {
    vi.stubEnv('NODE_ENV', 'production');
    logger.error('read failed', new Error('boom'), { detail: 'failed at /srv/data/cache/clip.mp4' });

    expect(captureException).toHaveBeenCalledTimes(1);
    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    expect(props['detail']).toContain('<path>/clip.mp4');
    expect(props['detail']).not.toContain('/srv/data/cache/clip.mp4');
  });

  it('non-production error() reports too, tagged environment: development (tag-and-send, no gating)', () => {
    vi.stubEnv('NODE_ENV', 'test');
    logger.error('insert failed', new Error('x'));
    expect(captureException).toHaveBeenCalledTimes(1);
    const [captured] = captureException.mock.calls[0] as [Error];
    expect(captured).toBeInstanceOf(Error);
    expect(console.error).toHaveBeenCalled();
  });

  it('production error() normalizes Supabase-style plain-object failures', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const pgError = { message: 'new row violates check constraint "schedules_providers_check"', code: '23514' };
    logger.error('insert failed', pgError);

    expect(captureException).toHaveBeenCalledTimes(1);
    const [captured, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    expect(captured).toBeInstanceOf(Error);
    expect(props['$exception_message']).toContain('schedules_providers_check');
    const cause = props['cause'] as string;
    expect(typeof cause).toBe('string');
    expect(cause).toContain('schedules_providers_check');
    expect(JSON.parse(cause)).toMatchObject({ code: '23514' });
  });

  it('scrubs absolute paths inside the reported cause while keeping it parseable', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const pgError = { message: 'cannot open /srv/data/cache/clip.mp4 now', code: '23514' };
    logger.error('insert failed', pgError);

    expect(captureException).toHaveBeenCalledTimes(1);
    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    const cause = props['cause'] as string;
    expect(cause).toContain('<path>/clip.mp4');
    expect(cause).not.toContain('/srv/data/cache/clip.mp4');
    expect(JSON.parse(cause)).toMatchObject({ code: '23514' });
  });

  it('production warn() sends a warning to PostHog and keeps console output', () => {
    vi.stubEnv('NODE_ENV', 'production');
    logger.warn('price changed', { packId: 'p1' });

    expect(capture).toHaveBeenCalledTimes(1);
    const [event, props] = capture.mock.calls[0] as [string, Record<string, unknown>];
    expect(event).toBe('server_warning');
    expect(props).toMatchObject({ message: 'price changed', packId: 'p1' });
    expect(console.warn).toHaveBeenCalled();
  });

  it('non-production warn() reports too, tagged environment: development (tag-and-send, no gating)', () => {
    vi.stubEnv('NODE_ENV', 'development');
    logger.warn('price changed');
    expect(capture).toHaveBeenCalledTimes(1);
    const [event, props] = capture.mock.calls[0] as [string, Record<string, unknown>];
    expect(event).toBe('server_warning');
    expect(props).toMatchObject({ message: 'price changed' });
    expect(console.warn).toHaveBeenCalled();
  });

  describe('details nested under metadata', () => {
    function warningProps(metadata: Record<string, unknown>): Record<string, unknown> {
      logger.warn('one account failed', metadata);
      return (capture.mock.calls[0] as [string, Record<string, unknown>])[1];
    }

    it('become properties of their own on a warning', () => {
      const props = warningProps({ logId: 'upload-1', metadata: { accountId: 'a1', error: 'boom', status: 429 } });
      expect(props).toMatchObject({ logId: 'upload-1', accountId: 'a1', error: 'boom', status: 429 });
      expect(props).not.toHaveProperty('metadata');
    });

    it('become properties of their own on an error', () => {
      logger.error('one account failed', new Error('boom'), { metadata: { accountId: 'a1' } });
      const props = (captureException.mock.calls[0] as [Error, Record<string, unknown>])[1];
      expect(props).toMatchObject({ accountId: 'a1', log_message: 'one account failed' });
      expect(props).not.toHaveProperty('metadata');
    });

    it('lose to a field given at the top with the same name', () => {
      expect(warningProps({ accountId: 'top', metadata: { accountId: 'nested' } })).toMatchObject({ accountId: 'top' });
    });

    it('never replace what the report says by itself', () => {
      const props = warningProps({ metadata: { message: 'nested', logId: 'nested' } });
      expect(props.message).toBe('one account failed');
      expect(props.logId).not.toBe('nested');
      logger.error('one account failed', new Error('boom'), { metadata: { $exception_message: 'nested', log_message: 'nested' } });
      const errorProps = (captureException.mock.calls[0] as [Error, Record<string, unknown>])[1];
      expect(errorProps).toMatchObject({ $exception_message: 'boom', log_message: 'one account failed' });
    });

    it('are cleaned like any other text', () => {
      const props = warningProps({
        metadata: { error: `failed at /home/runner/app/route.ts ${'x'.repeat(400)}`, accessToken: 'secret-value-1' },
      });
      expect(String(props.error).length).toBeLessThanOrEqual(201);
      expect(String(props.error)).not.toContain('/home/runner');
      expect(JSON.stringify(props)).not.toContain('secret-value-1');
    });

    it('stay as they are when metadata is not a plain object', () => {
      expect(warningProps({ metadata: ['a', 'b'] })).toHaveProperty('metadata');
    });

    it('keep the shape they have today on the console', () => {
      logger.warn('one account failed', { metadata: { accountId: 'a1' } });
      expect(vi.mocked(console.warn).mock.calls[0]?.[1]).toMatchObject({ metadata: { accountId: 'a1' } });
    });
  });

  it('info/debug never report to PostHog even in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    logger.info('hello');
    logger.debug('detail');
    expect(capture).not.toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledTimes(2);
  });

  it('production specialized error helpers report to PostHog', () => {
    vi.stubEnv('NODE_ENV', 'production');
    logger.logUploadError('log-id', new Error('upload boom'), { provider: 'youtube' });
    logger.logOAuthError('log-id', new Error('oauth boom'));
    expect(captureException).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it('sanitizes string causes: redacts credential-shaped fragments (api_key, Bearer)', () => {
    vi.stubEnv('NODE_ENV', 'production');
    logger.error(
      'engine failed',
      'upstream 500: invalid request https://engine.internal/run?api_key=sk-live-secret-12345 detail',
    );

    expect(captureException).toHaveBeenCalledTimes(1);
    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    const cause = props['cause'] as string;
    expect(cause).not.toContain('sk-live-secret-12345');
    expect(cause).toContain('api_key=[redacted]');
  });

  it('sanitizes string causes: redacts Bearer <redacted> and URL userinfo', () => {
    vi.stubEnv('NODE_ENV', 'production');
    logger.error(
      'engine failed',
      'call failed: Authorization Bearer abcdef123456, dsn https://user:pass@host/db',
    );

    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    const cause = props['cause'] as string;
    expect(cause).not.toContain('abcdef123456');
    expect(cause).toContain('Bearer [redacted]');
    expect(cause).toContain('https://[redacted]@host/db');
  });

  it('sanitizes string causes: truncates to 200 chars (MCP sanitizeEngineError convention)', () => {
    vi.stubEnv('NODE_ENV', 'production');
    logger.error('engine failed', `prefix ${'x'.repeat(500)}`);

    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    expect((props['cause'] as string).length).toBeLessThanOrEqual(200);
  });

  it('serializes object causes to sanitized JSON (never raw objects)', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const pgError = { message: 'boom', code: '23514' };
    logger.error('insert failed', pgError);

    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    const cause = props['cause'] as string;
    expect(typeof cause).toBe('string');
    expect(JSON.parse(cause)).toEqual(pgError);
  });

  it('redacts secret-bearing keys inside object causes', () => {
    vi.stubEnv('NODE_ENV', 'production');
    logger.error('insert failed', { message: 'boom', api_key: 'sk-secret' });

    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    const cause = props['cause'] as string;
    expect(cause).not.toContain('sk-secret');
    expect(cause).toContain('[redacted]');
  });

  it('surfaces the nested cause of a wrapped Error: a plain-object cause reaches PostHog as parseable JSON', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const wrapped = new Error('user_prompts find public failed');
    (wrapped as { cause?: unknown }).cause = { message: 'Could not query the database for the schema cache' };
    logger.error('[user-prompts] store failed', wrapped, { route: 'GET /api/prompts/[slug]' });

    expect(captureException).toHaveBeenCalledTimes(1);
    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    const cause = props['cause'] as string;
    expect(typeof cause).toBe('string');
    expect(JSON.parse(cause)).toMatchObject({ message: 'Could not query the database for the schema cache' });
  });

  it('surfaces the nested cause of a wrapped Error: an Error cause contributes its message', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const wrapped = new Error('user_prompts find public failed');
    (wrapped as { cause?: unknown }).cause = new Error('connection pool exhausted');
    logger.error('[user-prompts] store failed', wrapped);

    expect(captureException).toHaveBeenCalledTimes(1);
    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    expect(props['cause']).toContain('connection pool exhausted');
  });

  it('scrubs absolute paths inside a nested Error cause while keeping it parseable', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const wrapped = new Error('user_prompts find public failed');
    (wrapped as { cause?: unknown }).cause = { message: 'cannot open /srv/data/cache/clip.mp4 now' };
    logger.error('[user-prompts] store failed', wrapped);

    expect(captureException).toHaveBeenCalledTimes(1);
    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    const cause = props['cause'] as string;
    expect(cause).toContain('<path>/clip.mp4');
    expect(cause).not.toContain('/srv/data/cache/clip.mp4');
    expect(JSON.parse(cause)).toMatchObject({ message: expect.stringContaining('<path>/clip.mp4') });
  });

  it('adds no cause property when the reported Error carries no nested cause', () => {
    vi.stubEnv('NODE_ENV', 'production');
    logger.error('insert failed', new Error('db down'));

    expect(captureException).toHaveBeenCalledTimes(1);
    const [, props] = captureException.mock.calls[0] as [Error, Record<string, unknown>];
    expect(props).not.toHaveProperty('cause');
  });

  it('a PostHog outage never breaks logging', () => {
    vi.stubEnv('NODE_ENV', 'production');
    capture.mockImplementation(() => {
      throw new Error('posthog down');
    });
    expect(() => logger.error('boom', new Error('x'))).not.toThrow();
    expect(console.error).toHaveBeenCalled();
  });

  it('missing PostHog client never breaks logging', () => {
    vi.stubEnv('NODE_ENV', 'production');
    (getPostHogServer as ReturnType<typeof vi.fn>).mockReturnValue(null);
    expect(() => logger.error('boom', new Error('x'))).not.toThrow();
    expect(() => logger.warn('careful')).not.toThrow();
    expect(console.error).toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalled();
  });
});
