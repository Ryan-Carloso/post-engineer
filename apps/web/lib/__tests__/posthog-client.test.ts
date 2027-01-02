import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('posthog-js', () => ({
  default: {
    init: vi.fn(),
    identify: vi.fn(),
    reset: vi.fn(),
    capture: vi.fn(),
    captureException: vi.fn(),
  },
}));

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: vi.fn(() => ({
    auth: {
      getSession: vi.fn(() => Promise.resolve({ data: { session: null } })),
      onAuthStateChange: vi.fn(),
    },
  })),
}));

import posthog from 'posthog-js';
import { annotateOpaqueScriptError } from '@/lib/posthog-client';

function exceptionEvent(properties: Record<string, unknown>) {
  return { event: '$exception', properties };
}

describe('annotateOpaqueScriptError', () => {
  it('renames a stackless Safari "Script error." $exception out of error tracking', () => {
    const event = exceptionEvent({
      $exception_message: 'Script error.',
      $exception_list: [{ value: 'Script error.', type: 'Error' }],
      $current_url: 'https://post-engineer.com/posts',
      $browser: 'Safari',
    });

    const result = annotateOpaqueScriptError(event);

    expect(result.event).toBe('opaque_script_error');
    expect(result.properties).toEqual({
      $current_url: 'https://post-engineer.com/posts',
      $browser: 'Safari',
      opaque_script_error: true,
    });
  });

  it('detects the masked message from $exception_list alone', () => {
    const event = exceptionEvent({
      $exception_list: [{ value: 'Script error.', type: 'Error', stacktrace: { frames: [] } }],
      $current_url: 'https://post-engineer.com/recipes',
    });

    const result = annotateOpaqueScriptError(event);

    expect(result.event).toBe('opaque_script_error');
    expect(result.properties).toMatchObject({ opaque_script_error: true });
    expect(result.properties.$exception_list).toBeUndefined();
  });

  it('keeps a "Script error." that carries a stack frame as a real $exception', () => {
    const event = exceptionEvent({
      $exception_message: 'Script error.',
      $exception_list: [
        {
          value: 'Script error.',
          type: 'Error',
          stacktrace: { frames: [{ filename: 'https://post-engineer.com/_next/static/chunk.js' }] },
        },
      ],
    });

    const result = annotateOpaqueScriptError(event);

    expect(result).toBe(event);
    expect(result.event).toBe('$exception');
  });

  it('keeps real exceptions untouched', () => {
    const event = exceptionEvent({
      $exception_message: 'Cannot read properties of undefined',
      $exception_list: [
        {
          value: 'Cannot read properties of undefined',
          type: 'TypeError',
          stacktrace: { frames: [{ filename: 'chunk.js' }] },
        },
      ],
    });

    expect(annotateOpaqueScriptError(event)).toBe(event);
    expect(event.event).toBe('$exception');
  });

  it('keeps non-exception events untouched', () => {
    const event = { event: 'pageview', properties: { $exception_message: 'Script error.' } };

    expect(annotateOpaqueScriptError(event)).toBe(event);
    expect(event.event).toBe('pageview');
  });
});

describe('initClientPosthog wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test_key');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('registers annotateOpaqueScriptError as before_send', async () => {
    const { initClientPosthog } = await import('@/lib/posthog-client');
    initClientPosthog();

    expect(vi.mocked(posthog.init)).toHaveBeenCalledTimes(1);
    const config = vi.mocked(posthog.init).mock.calls[0]?.[1] as {
      capture_exceptions?: unknown;
      before_send?: unknown;
    };
    expect(config.capture_exceptions).toBe(true);
    expect(typeof config.before_send).toBe('function');

    const beforeSend = config.before_send as (event: {
      event: string;
      properties: Record<string, unknown>;
    }) => { event: string; properties: Record<string, unknown> };
    const result = beforeSend({
      event: '$exception',
      properties: { $exception_message: 'Script error.', $exception_list: [{ value: 'Script error.' }] },
    });
    expect(result.event).toBe('opaque_script_error');
  });
});
