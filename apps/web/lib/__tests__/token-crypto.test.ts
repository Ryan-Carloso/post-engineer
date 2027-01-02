import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { encryptTokens, decryptTokens, encryptJson, decryptJson, TokenDecryptError, type TokenEncryptionContext } from '@/lib/token-crypto';

const VALID_KEY = Buffer.alloc(32).toString('base64');
const SHORT_KEY = Buffer.alloc(16).toString('base64');
const ACCOUNT_CTX: TokenEncryptionContext = {
  purpose: 'social-account-tokens',
  userId: 'user-1',
  provider: 'youtube',
  accountId: 'channel-1',
};
const TOOL_CTX: TokenEncryptionContext = { purpose: 'user-tool-config', userId: 'user-1' };

describe('token-crypto', () => {
  const originalEnv = process.env.TOKEN_ENCRYPTION_KEY;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.TOKEN_ENCRYPTION_KEY;
    } else {
      process.env.TOKEN_ENCRYPTION_KEY = originalEnv;
    }
  });

  describe('encryptTokens', () => {
    beforeEach(() => {
      process.env.TOKEN_ENCRYPTION_KEY = VALID_KEY;
    });

    it('returns string with v2 prefix and 4 dot-separated parts', () => {
      const result = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      const parts = result.split('.');
      expect(parts).toHaveLength(4);
      expect(parts[0]).toBe('v2');
    });

    it('produces different output each time (random IV)', () => {
      const a = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      const b = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      expect(a).not.toBe(b);
    });
  });

  describe('decryptTokens', () => {
    beforeEach(() => {
      process.env.TOKEN_ENCRYPTION_KEY = VALID_KEY;
    });

    it('roundtrip: encrypt then decrypt returns original payload', () => {
      const payload = { access_token: 'secret', refresh_token: 'refresh', expiry_date: 12345, extra: 'data' };
      const encrypted = encryptTokens(payload, ACCOUNT_CTX);
      const decrypted = decryptTokens(encrypted, ACCOUNT_CTX);
      expect(decrypted).toEqual(payload);
    });

    it('roundtrip with minimal payload', () => {
      const payload = { access_token: 'minimal' };
      const decrypted = decryptTokens(encryptTokens(payload, ACCOUNT_CTX), ACCOUNT_CTX);
      expect(decrypted).toEqual(payload);
    });

    it('throws on tampered ciphertext', () => {
      const encrypted = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      const parts = encrypted.split('.');
      parts[3] = parts[3] + 'x';
      expect(() => decryptTokens(parts.join('.'), ACCOUNT_CTX)).toThrow();
    });

    it('names undecryptable blobs TokenDecryptError so callers can tell a dead token from a transient failure', () => {
      const encrypted = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      const parts = encrypted.split('.');
      parts[3] = parts[3] + 'x';
      expect(() => decryptTokens(parts.join('.'), ACCOUNT_CTX)).toThrow(TokenDecryptError);
      expect(() => decryptTokens('not-a-token', ACCOUNT_CTX)).toThrow(TokenDecryptError);
    });

    it('throws on wrong version prefix', () => {
      const encrypted = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      const parts = encrypted.split('.');
      parts[0] = 'v9';
      expect(() => decryptTokens(parts.join('.'), ACCOUNT_CTX)).toThrow();
    });

    it('throws on completely invalid string', () => {
      expect(() => decryptTokens('not-a-token', ACCOUNT_CTX)).toThrow();
    });
  });

  describe('encryptJson/decryptJson', () => {
    beforeEach(() => {
      process.env.TOKEN_ENCRYPTION_KEY = VALID_KEY;
    });

    it('roundtrips a plain JSON object through the same v2 envelope', () => {
      const payload = { tavily: 'tvly-fake-key-1234', pexels: 'pxls-fake-key-5678' };
      const encrypted = encryptJson(payload, TOOL_CTX);
      expect(encrypted.split('.')[0]).toBe('v2');
      expect(decryptJson(encrypted, TOOL_CTX)).toEqual(payload);
    });

    it('never leaves a key value readable in the ciphertext', () => {
      const encrypted = encryptJson({ tavily: 'tvly-fake-key-1234' }, TOOL_CTX);
      expect(encrypted).not.toContain('tvly-fake-key-1234');
    });

    it('a token blob decrypts as JSON too: one envelope, not two schemes', () => {
      const encrypted = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      expect(decryptJson(encrypted, ACCOUNT_CTX)).toEqual({ access_token: 'tok' });
    });

    it('throws TokenDecryptError on a tampered blob', () => {
      const encrypted = encryptJson({ tavily: 'tvly-fake-key-1234' }, TOOL_CTX);
      const parts = encrypted.split('.');
      parts[3] = parts[3] + 'x';
      expect(() => decryptJson(parts.join('.'), TOOL_CTX)).toThrow(TokenDecryptError);
    });

    it('throws TokenDecryptError on a blob that decrypts to a non-object', () => {
      const encrypted = encryptJson(['tavily'] as unknown as Record<string, unknown>, TOOL_CTX);
      expect(() => decryptJson(encrypted, TOOL_CTX)).toThrow(TokenDecryptError);
    });
  });

  describe('missing/invalid key', () => {
    it('throws when TOKEN_ENCRYPTION_KEY is not defined', () => {
      delete process.env.TOKEN_ENCRYPTION_KEY;
      expect(() => encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX)).toThrow('TOKEN_ENCRYPTION_KEY is not defined');
    });

    it('throws when key decodes to wrong length', () => {
      process.env.TOKEN_ENCRYPTION_KEY = SHORT_KEY;
      expect(() => encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX)).toThrow('32 bytes');
    });
  });

  describe('decrypt with a missing or invalid key', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('decryptTokens throws a plain Error, not TokenDecryptError, when the key is missing', () => {
      process.env.TOKEN_ENCRYPTION_KEY = VALID_KEY;
      const encrypted = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      vi.stubEnv('TOKEN_ENCRYPTION_KEY', undefined);
      expect(() => decryptTokens(encrypted, ACCOUNT_CTX)).toThrow('TOKEN_ENCRYPTION_KEY is not defined');
      expect(() => decryptTokens(encrypted, ACCOUNT_CTX)).not.toThrow(TokenDecryptError);
    });

    it('decryptJson throws a plain Error, not TokenDecryptError, when the key is missing', () => {
      process.env.TOKEN_ENCRYPTION_KEY = VALID_KEY;
      const encrypted = encryptJson({ tavily: 'tvly-fake-key-1234' }, TOOL_CTX);
      vi.stubEnv('TOKEN_ENCRYPTION_KEY', undefined);
      expect(() => decryptJson(encrypted, TOOL_CTX)).toThrow('TOKEN_ENCRYPTION_KEY is not defined');
      expect(() => decryptJson(encrypted, TOOL_CTX)).not.toThrow(TokenDecryptError);
    });

    it('decryptTokens throws a plain Error, not TokenDecryptError, when the key is the wrong length', () => {
      process.env.TOKEN_ENCRYPTION_KEY = VALID_KEY;
      const encrypted = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      vi.stubEnv('TOKEN_ENCRYPTION_KEY', SHORT_KEY);
      expect(() => decryptTokens(encrypted, ACCOUNT_CTX)).toThrow(
        'TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes',
      );
      expect(() => decryptTokens(encrypted, ACCOUNT_CTX)).not.toThrow(TokenDecryptError);
    });
  });

  describe('context binding (issue #1413)', () => {
    const LEGACY_V1_BLOB =
      'v1.AAECAwQFBgcICQoL.l6-EyxR0s82nUWWWNXPuPA.8-lSMWOY_IqdDD2OmG38NnYAzf3e_vbbvK6HeehBLUPOhdnDPgJClGekouHL02w4FpjynYbu9PPenDsxd_nbhP0';
    const LEGACY_PAYLOAD = { access_token: 'legacy-secret', refresh_token: 'legacy-refresh' };

    beforeEach(() => {
      process.env.TOKEN_ENCRYPTION_KEY = VALID_KEY;
    });

    it('roundtrips under its context with the v2 prefix and a 16-byte tag', () => {
      const encrypted = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      const parts = encrypted.split('.');
      expect(parts).toHaveLength(4);
      expect(parts[0]).toBe('v2');
      expect(Buffer.from(parts[2], 'base64url')).toHaveLength(16);
      expect(decryptTokens(encrypted, ACCOUNT_CTX)).toEqual({ access_token: 'tok' });
    });

    it('a value stored for one account does not decrypt for another account', () => {
      const encrypted = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      expect(() => decryptTokens(encrypted, { ...ACCOUNT_CTX, accountId: 'channel-2' })).toThrow(
        TokenDecryptError,
      );
    });

    it('a value stored for one user does not decrypt for another user', () => {
      const encrypted = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      expect(() => decryptTokens(encrypted, { ...ACCOUNT_CTX, userId: 'user-2' })).toThrow(
        TokenDecryptError,
      );
    });

    it('a value stored for one provider does not decrypt for another provider', () => {
      const encrypted = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      expect(() => decryptTokens(encrypted, { ...ACCOUNT_CTX, provider: 'tiktok' })).toThrow(
        TokenDecryptError,
      );
    });

    it('a value stored for one purpose does not decrypt under another purpose', () => {
      const encrypted = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX);
      expect(
        () => decryptTokens(encrypted, { ...ACCOUNT_CTX, purpose: 'pending-blog-selection' }),
      ).toThrow(TokenDecryptError);
    });

    it('still decrypts a legacy v1 blob and re-saves it in the new version', () => {
      expect(decryptTokens(LEGACY_V1_BLOB, ACCOUNT_CTX)).toEqual(LEGACY_PAYLOAD);
      const resaved = encryptTokens(LEGACY_PAYLOAD, ACCOUNT_CTX);
      expect(resaved.split('.')[0]).toBe('v2');
      expect(decryptTokens(resaved, ACCOUNT_CTX)).toEqual(LEGACY_PAYLOAD);
      expect(() => decryptTokens(resaved, { ...ACCOUNT_CTX, accountId: 'channel-2' })).toThrow(
        TokenDecryptError,
      );
    });

    it('rejects a legacy v1 blob whose auth tag was truncated', () => {
      const parts = LEGACY_V1_BLOB.split('.');
      parts[2] = Buffer.from(parts[2], 'base64url').subarray(0, 8).toString('base64url');
      expect(() => decryptTokens(parts.join('.'), ACCOUNT_CTX)).toThrow(TokenDecryptError);
    });

    it('rejects a v2 blob whose auth tag was truncated', () => {
      const parts = encryptTokens({ access_token: 'tok' }, ACCOUNT_CTX).split('.');
      parts[2] = Buffer.from(parts[2], 'base64url').subarray(0, 8).toString('base64url');
      expect(() => decryptTokens(parts.join('.'), ACCOUNT_CTX)).toThrow(TokenDecryptError);
    });

    it('fails fast when the context has an empty account id', () => {
      expect(() => encryptTokens({ access_token: 'tok' }, { ...ACCOUNT_CTX, accountId: '' })).toThrow(
        /accountId/,
      );
    });

    it('encryptJson binds the blob to its user', () => {
      const encrypted = encryptJson({ tavily: 'tvly-fake-key-1234' }, TOOL_CTX);
      expect(decryptJson(encrypted, TOOL_CTX)).toEqual({ tavily: 'tvly-fake-key-1234' });
      expect(() => decryptJson(encrypted, { ...TOOL_CTX, userId: 'user-2' })).toThrow(
        TokenDecryptError,
      );
    });
  });
});
