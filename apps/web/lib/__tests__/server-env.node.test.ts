import { describe, it, expect } from 'vitest';
import { REQUIRED_SERVER_ENV, assertServerEnv, missingServerEnv } from '@/lib/server-env';

const fullEnv = Object.fromEntries(REQUIRED_SERVER_ENV.map((name) => [name, 'x'])) as NodeJS.ProcessEnv;

describe('missingServerEnv', () => {
  it('returns nothing when every required variable is set', () => {
    expect(missingServerEnv(fullEnv)).toEqual([]);
  });

  it('lists every missing variable at once', () => {
    expect(missingServerEnv({} as NodeJS.ProcessEnv)).toEqual([...REQUIRED_SERVER_ENV]);
  });

  it('treats blank values as missing', () => {
    const env = { ...fullEnv, TOKEN_ENCRYPTION_KEY: '   ' };
    expect(missingServerEnv(env)).toEqual(['TOKEN_ENCRYPTION_KEY']);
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
