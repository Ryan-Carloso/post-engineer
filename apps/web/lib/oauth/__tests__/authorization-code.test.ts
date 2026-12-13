import { describe, it, expect } from 'vitest';
import { decodeAuthorizationCode, encodeAuthorizationCode } from '../tokens';

const JWT = 'header.payload.signature';

describe('authorization code encoding', () => {
  it('decodes with atob, which is what the OpenAI relay runs', () => {
    expect(atob(encodeAuthorizationCode(JWT))).toBe(JWT);
  });

  it('would fail atob if the code stayed a raw JWT', () => {
    expect(() => atob(JWT)).toThrow();
  });

  it('round-trips a signed code through base64', () => {
    expect(decodeAuthorizationCode(encodeAuthorizationCode(JWT))).toBe(JWT);
  });

  it('passes a raw JWT through unchanged', () => {
    expect(decodeAuthorizationCode(JWT)).toBe(JWT);
  });

  it('rejects a value that does not decode to a JWT', () => {
    expect(() => decodeAuthorizationCode('not-a-jwt')).toThrow('not base64 of a JWT');
  });
});

