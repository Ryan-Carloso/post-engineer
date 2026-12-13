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

  it('emits only base64 characters that survive a URL and a form body', () => {
    const encoded = encodeAuthorizationCode('eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.c2lnbmF0dXJl');
    expect(encoded).toMatch(/^[A-Za-z0-9+/]*={0,2}$/);
    expect(encoded).not.toContain('+');
    expect(encoded).not.toContain('/');
    expect(encoded).not.toContain(' ');
  });

  it('rejects a value that does not decode to a JWT', () => {
    expect(() => decodeAuthorizationCode('not-a-jwt')).toThrow('not base64 of a JWT');
  });

  it('repairs a code whose base64 was form-decoded', () => {
    const encoded = encodeAuthorizationCode(JWT);
    expect(decodeAuthorizationCode(encoded.replace(/\+/g, ' '))).toBe(JWT);
  });
});

