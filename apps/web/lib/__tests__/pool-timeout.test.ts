import { describe, expect, it } from 'vitest';
import { TimeoutError } from '../errors';
import { isPoolTimeoutError } from '../pool-timeout';

const POOL_MESSAGE = 'Timed out acquiring connection from connection pool';

function withCause(message: string, cause: unknown): Error {
  return Object.assign(new Error(message), { cause });
}

describe('isPoolTimeoutError', () => {
  it('matches the exact pool-exhaustion message seen in prod', () => {
    expect(isPoolTimeoutError(new Error(POOL_MESSAGE))).toBe(true);
  });

  it('matches the message embedded in a longer error message', () => {
    expect(
      isPoolTimeoutError(new Error(`Postgrest error: ${POOL_MESSAGE} after 3 retries`)),
    ).toBe(true);
  });

  it('matches the message wrapped as an error cause', () => {
    expect(isPoolTimeoutError(withCause('query failed', new Error(POOL_MESSAGE)))).toBe(true);
  });

  it('matches the message nested two causes deep', () => {
    expect(
      isPoolTimeoutError(withCause('outer', withCause('middle', new Error(POOL_MESSAGE)))),
    ).toBe(true);
  });

  it('matches the pool phrase carried as a string cause', () => {
    expect(isPoolTimeoutError(withCause('query failed', POOL_MESSAGE))).toBe(true);
    expect(isPoolTimeoutError(withCause('query failed', `wrapped: ${POOL_MESSAGE}`))).toBe(
      true,
    );
  });

  it('matches the pool phrase in a string cause nested behind an error cause', () => {
    expect(
      isPoolTimeoutError(withCause('outer', withCause('middle', POOL_MESSAGE))),
    ).toBe(true);
  });

  it('rejects a string cause without the exact phrase', () => {
    expect(isPoolTimeoutError(withCause('query failed', 'timed out'))).toBe(false);
    expect(
      isPoolTimeoutError(withCause('query failed', 'Timed out acquiring connection')),
    ).toBe(false);
    expect(
      isPoolTimeoutError(withCause('query failed', 'Operation timed out after 1000ms')),
    ).toBe(false);
  });

  it('rejects a cyclic cause chain without hanging', () => {
    const cyclic = new Error('boom') as Error & { cause: unknown };
    cyclic.cause = cyclic;
    expect(isPoolTimeoutError(cyclic)).toBe(false);
  });

  it('rejects a withTimeout TimeoutError', () => {
    expect(isPoolTimeoutError(new TimeoutError('Operation timed out after 1000ms', 1000))).toBe(
      false,
    );
  });

  it('rejects a generic timed out error', () => {
    expect(isPoolTimeoutError(new Error('timed out'))).toBe(false);
  });

  it('rejects pool-adjacent strings without the exact phrase', () => {
    expect(isPoolTimeoutError(new Error('connection pool exhausted'))).toBe(false);
    expect(isPoolTimeoutError(new Error('Timed out acquiring connection'))).toBe(false);
    expect(isPoolTimeoutError(new Error('Timed out acquiring connection from the pool'))).toBe(
      false,
    );
  });

  it('rejects null, undefined and non-Error values', () => {
    expect(isPoolTimeoutError(null)).toBe(false);
    expect(isPoolTimeoutError(undefined)).toBe(false);
    expect(isPoolTimeoutError(42)).toBe(false);
    expect(isPoolTimeoutError(POOL_MESSAGE)).toBe(false);
    expect(isPoolTimeoutError({})).toBe(false);
  });

  it('rejects a cause chain that never carries the phrase', () => {
    expect(isPoolTimeoutError(withCause('outer', new Error('inner boom')))).toBe(false);
  });
});
