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

  it('emits only characters that survive a URL and a form body', () => {
    const encoded = encodeAuthorizationCode(JWT);
    expect(encoded).toMatch(/^[A-Za-z0-9+/]*={0,2}$/);
    expect(encoded).not.toContain('+');
    expect(encoded).not.toContain('/');
    expect(encoded).not.toContain(' ');
  });

  it('rejects a value that does not decode to a JWT', () => {
    expect(() => decodeAuthorizationCode('not-a-jwt')).toThrow('not base64 of a JWT');
  });
});

