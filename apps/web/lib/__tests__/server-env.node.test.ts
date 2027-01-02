import { describe, it, expect } from 'vitest';
import { REQUIRED_SERVER_ENV, assertServerEnv, missingServerEnv, tokenEncryptionKeyProblem } from '@/lib/server-env';

const validTokenKey = Buffer.alloc(32, 1).toString('base64');
const fullEnv = {
  ...Object.fromEntries(REQUIRED_SERVER_ENV.map((name) => [name, 'x'])),
  TOKEN_ENCRYPTION_KEY: validTokenKey,
} as unknown as NodeJS.ProcessEnv;

describe('missingServerEnv', () => {
  it('returns nothing when every required variable is set', () => {
    expect(missingServerEnv(fullEnv)).toEqual([]);
  });

  it('does not require the optional per-network OAuth variables, including Blogger', () => {
    expect(REQUIRED_SERVER_ENV).not.toContain('BLOGGER_CLIENT_ID');
    expect(REQUIRED_SERVER_ENV).not.toContain('BLOGGER_CLIENT_SECRET');
    expect(REQUIRED_SERVER_ENV).not.toContain('BLOGGER_REDIRECT_URI');
    expect(REQUIRED_SERVER_ENV).not.toContain('BLOGGER_REDIRECT_URI_LOCAL');
    expect(missingServerEnv({ ...fullEnv, BLOGGER_CLIENT_ID: '' } as unknown as NodeJS.ProcessEnv)).toEqual([]);
  });

  it('lists every missing variable at once', () => {
    expect(missingServerEnv({} as NodeJS.ProcessEnv)).toEqual([...REQUIRED_SERVER_ENV]);
  });

  it('treats blank values as missing', () => {
    const env = { ...fullEnv, TOKEN_ENCRYPTION_KEY: '   ' };
    expect(missingServerEnv(env)).toEqual(['TOKEN_ENCRYPTION_KEY']);
  });
});

describe('optional provider configuration', () => {
  it('does not require Tumblr OAuth variables to boot the server', () => {
    for (const name of [
      'TUMBLR_CLIENT_ID',
      'TUMBLR_CLIENT_SECRET',
      'TUMBLR_REDIRECT_URI',
      'TUMBLR_REDIRECT_URI_LOCAL',
    ]) {
      expect(REQUIRED_SERVER_ENV).not.toContain(name);
    }
    const envWithoutTumblr = Object.fromEntries(
      Object.entries(fullEnv).filter(([key]) => !key.startsWith('TUMBLR_')),
    ) as NodeJS.ProcessEnv;
    expect(missingServerEnv(envWithoutTumblr)).toEqual([]);
    expect(() => assertServerEnv(envWithoutTumblr)).not.toThrow();
  });
});

describe('tokenEncryptionKeyProblem', () => {
  it('accepts a key that decodes to 32 bytes', () => {
    expect(tokenEncryptionKeyProblem(fullEnv)).toBeNull();
  });

  it('rejects a key that does not decode to 32 bytes', () => {
    expect(tokenEncryptionKeyProblem({ TOKEN_ENCRYPTION_KEY: 'not-a-32-byte-key' } as unknown as NodeJS.ProcessEnv)).toMatch(/32 bytes/);
    expect(() => assertServerEnv({ ...fullEnv, TOKEN_ENCRYPTION_KEY: 'short' })).toThrow(/TOKEN_ENCRYPTION_KEY/);
  });

  it('stays silent when the variable is absent (missing check reports it)', () => {
    expect(tokenEncryptionKeyProblem({} as unknown as NodeJS.ProcessEnv)).toBeNull();
  });
});

describe('assertServerEnv', () => {
  it('does not throw when every required variable is set', () => {
    expect(() => assertServerEnv(fullEnv)).not.toThrow();
  });

  it('throws naming all missing variables when any are absent', () => {
    expect(() => assertServerEnv({ NEXT_PUBLIC_SUPABASE_URL: 'x' } as unknown as NodeJS.ProcessEnv)).toThrow(
      /SUPABASE_SERVICE_ROLE_KEY.*TOKEN_ENCRYPTION_KEY.*NEXT_PUBLIC_APP_URL/,
    );
  });
});

describe('assertServerEnv publish dispatch', () => {
  const wakeupEnv = {
    ...fullEnv,
    PUBLISH_DISPATCH: 'wakeup',
    WAKEUP_URL: 'https://wakeup.example.workers.dev',
    WAKEUP_API_TOKEN: 'token',
    WAKEUP_SIGNING_SECRET: 'secret',
  } as NodeJS.ProcessEnv;

  it('refuses to start on Vercel without wakeup dispatch', () => {
    expect(() => assertServerEnv({ ...fullEnv, VERCEL: '1' })).toThrow(/PUBLISH_DISPATCH=wakeup is required on Vercel/);
  });

  it('starts on Vercel with complete wakeup settings', () => {
    expect(() => assertServerEnv({ ...wakeupEnv, VERCEL: '1' })).not.toThrow();
  });

  it('refuses wakeup dispatch without its token, secret or url', () => {
    expect(() => assertServerEnv({ ...wakeupEnv, WAKEUP_SIGNING_SECRET: ' ' })).toThrow(/WAKEUP_SIGNING_SECRET/);
    expect(() => assertServerEnv({ ...wakeupEnv, WAKEUP_URL: 'http://plain.example' })).toThrow(/https/);
  });

  it('refuses an unknown dispatch mode', () => {
    expect(() => assertServerEnv({ ...fullEnv, PUBLISH_DISPATCH: 'cron' })).toThrow(/interval" or "wakeup/);
  });
});

describe('assertServerEnv trusted proxy hops', () => {
  it('stays optional: unset boots, a malformed value refuses to start', () => {
    expect(REQUIRED_SERVER_ENV).not.toContain('TRUSTED_PROXY_HOPS');
    expect(() => assertServerEnv(fullEnv)).not.toThrow();
    expect(() => assertServerEnv({ ...fullEnv, TRUSTED_PROXY_HOPS: '2' })).not.toThrow();
    expect(() => assertServerEnv({ ...fullEnv, TRUSTED_PROXY_HOPS: 'abc' })).toThrow(/TRUSTED_PROXY_HOPS/);
    expect(() => assertServerEnv({ ...fullEnv, TRUSTED_PROXY_HOPS: '-1' })).toThrow(/TRUSTED_PROXY_HOPS/);
  });
});
