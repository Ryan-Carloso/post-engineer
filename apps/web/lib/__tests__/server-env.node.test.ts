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
