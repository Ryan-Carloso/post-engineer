import { afterEach, describe, expect, it, vi } from 'vitest';
import { logError, logInfo } from '../log';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('logging', () => {
  it('writes one JSON line to the console channel of its level', () => {
    const infos = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    logInfo('wakeup.probe', { key: 'k' });
    logError('wakeup.probe_failed', { key: 'k', attempt: 2 });
    expect(JSON.parse(String(infos.mock.calls[0][0]))).toEqual({ level: 'info', event: 'wakeup.probe', key: 'k' });
    expect(JSON.parse(String(errors.mock.calls[0][0]))).toEqual({ level: 'error', event: 'wakeup.probe_failed', key: 'k', attempt: 2 });
  });

  it('never throws when the console rejects the line, so a broken logger cannot unwind a retry', () => {
    const warns = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => {
      throw new Error('logger down');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {
      throw new Error('logger down');
    });
    expect(() => logInfo('wakeup.probe', { key: 'k' })).not.toThrow();
    expect(() => logError('wakeup.probe_failed', { key: 'k' })).not.toThrow();
    expect(warns).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(warns.mock.calls[0][0]))).toEqual({ level: 'warn', event: 'log.write_failed', error: 'Error: logger down' });
  });
});
