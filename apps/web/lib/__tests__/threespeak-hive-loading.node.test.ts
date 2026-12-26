import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const LOAD_FAILURE = 'dhive chunk failed to load';
const loadDhive = vi.fn(() => {
  throw new Error(LOAD_FAILURE);
});

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: unknown) => error,
  );
}

describe('threespeak-hive library loading', () => {
  beforeEach(() => {
    vi.resetModules();
    loadDhive.mockClear();
    vi.doMock('@hiveio/dhive', loadDhive);
  });

  afterEach(() => {
    vi.doUnmock('@hiveio/dhive');
    vi.resetModules();
  });

  it('does not load dhive when the module is imported', async () => {
    const threespeak = await import('@/lib/threespeak-hive');

    expect(threespeak.threespeakWatchUrl('alice', 'abc12345')).toBe('https://3speak.tv/watch?v=alice/abc12345');
    expect(loadDhive).not.toHaveBeenCalled();
  });

  it('does not report a failed library load as invalid credentials on login', async () => {
    const { loginToThreespeak } = await import('@/lib/threespeak-hive');
    const fetchFn = vi.fn<typeof fetch>();

    const error = await rejectionOf(loginToThreespeak('alice', 'posting-key', fetchFn));

    expect(loadDhive).toHaveBeenCalled();
    expect(error).toMatchObject({ cause: { message: LOAD_FAILURE } });
    expect(error).not.toHaveProperty('code', 'invalid_credentials');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('does not report a failed library load as invalid credentials on publish', async () => {
    const { publishThreespeakUploadedVideo } = await import('@/lib/threespeak-hive');
    const { classifyUploadAccountError } = await import('@/lib/upload/account-error');
    const fetchFn = vi.fn<typeof fetch>();

    const error = await rejectionOf(publishThreespeakUploadedVideo({
      username: 'alice',
      postingKey: 'posting-key',
      embedPermlink: 'abc12345',
      embedUrl: 'https://play.3speak.tv/embed?v=alice/abc12345',
      duration: 45,
      caption: 'My first video',
    }, fetchFn));

    expect(error).toMatchObject({ cause: { message: LOAD_FAILURE } });
    expect(classifyUploadAccountError(error).errorCode).toBe('transient');
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
