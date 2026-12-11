import { describe, expect, it } from 'vitest';
import { dispatchEnvProblems, publishDispatchMode, readWakeupConfig } from '@/lib/dispatch/config';

const wakeup = {
  PUBLISH_DISPATCH: 'wakeup',
  WAKEUP_URL: 'https://wakeup.example.workers.dev/',
  WAKEUP_API_TOKEN: 'token',
  WAKEUP_SIGNING_SECRET: 'secret',
} as unknown as NodeJS.ProcessEnv;

describe('publish dispatch config', () => {
  it('defaults to the interval scheduler so self-hosting keeps working', () => {
    expect(publishDispatchMode({} as NodeJS.ProcessEnv)).toBe('interval');
    expect(dispatchEnvProblems({} as NodeJS.ProcessEnv)).toEqual([]);
  });

  it('selects wakeup only when asked', () => {
    expect(publishDispatchMode(wakeup)).toBe('wakeup');
    expect(dispatchEnvProblems(wakeup)).toEqual([]);
  });

  it('lists every missing wakeup setting', () => {
    expect(dispatchEnvProblems({ PUBLISH_DISPATCH: 'wakeup' } as unknown as NodeJS.ProcessEnv)).toHaveLength(3);
  });

  it('reads the config without a trailing slash and throws when it is incomplete', () => {
    expect(readWakeupConfig(wakeup)).toEqual({
      url: 'https://wakeup.example.workers.dev',
      apiToken: 'token',
      signingSecret: 'secret',
    });
    expect(() => readWakeupConfig({ PUBLISH_DISPATCH: 'wakeup' } as unknown as NodeJS.ProcessEnv)).toThrow(/WAKEUP_URL/);
  });
});
