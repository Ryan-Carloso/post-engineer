import { describe, it, expect } from 'vitest';
import { decodeAuthorizationCode, encodeAuthorizationCode } from '../tokens';

const JWT = 'header.payload.signature';

describe('authorization code encoding', () => {
  it('round-trips a signed code through base64', () => {
    expect(decodeAuthorizationCode(encodeAuthorizationCode(JWT))).toBe(JWT);
  });

  it('passes a raw JWT through unchanged', () => {
    expect(decodeAuthorizationCode(JWT)).toBe(JWT);
  });

  it('keeps a value that does not decode to a JWT', () => {
    expect(decodeAuthorizationCode('not-a-jwt')).toBe('not-a-jwt');
  });
});

