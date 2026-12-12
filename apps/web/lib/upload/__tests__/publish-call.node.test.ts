import { describe, expect, it } from 'vitest';
import {
  parsePendingRemote,
  publishCallOf,
  remoteCallFor,
  type PendingRemote,
  type PublishCall,
} from '@/lib/upload/remote-work';

const REMOTE: PendingRemote = { id: 'job-1', checks: 1, firstCheckAt: '2026-06-01T12:00:00.000Z' };

describe('publishCallOf', () => {
  it('keeps a publish call as it was given', () => {
    const call: PublishCall = {
      signal: new AbortController().signal,
      resumeFor: () => parsePendingRemote(REMOTE),
      remember: async () => undefined,
    };

    expect(publishCallOf(call)).toBe(call);
  });

  it('turns a bare invocation signal into a call with nothing parked', async () => {
    const signal = new AbortController().signal;
    const call = publishCallOf(signal);

    expect(call?.signal).toBe(signal);
    expect(call?.resumeFor('any-account')).toBeNull();
    await expect(call?.remember('any-account', REMOTE)).resolves.toBeUndefined();
    expect(call === undefined ? null : remoteCallFor(call, 'any-account').resume).toBeNull();
  });

  it('answers undefined when the caller gave nothing', () => {
    expect(publishCallOf(undefined)).toBeUndefined();
  });
});
