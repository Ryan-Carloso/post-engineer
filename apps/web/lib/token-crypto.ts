import 'server-only';

import crypto from 'crypto';

const VERSION = 'v2';
const LEGACY_VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const AUTH_TAG_LENGTH = 16;

export type TokenEncryptionContext =
  | { purpose: 'social-account-tokens'; userId: string; provider: string; accountId: string }
  | { purpose: 'pending-blog-selection'; userId: string; provider: string; accountId: string }
  | { purpose: 'user-tool-config'; userId: string }
  | { purpose: 'live-connection'; userId: string; provider: string; accountId: string }
  | { purpose: 'whop-tokens'; userId: string; provider: string; accountId: string }
  | { purpose: 'whop-code-verifier'; userId: string; provider: string; accountId: string }
  | { purpose: 'oauth-state-context'; userId: string; provider: string }
  | { purpose: 'oauth-pending-confirmation'; userId: string; provider: string };

export type AccountTokenEncryptionContext =
  | { purpose: 'social-account-tokens'; userId: string; provider: string; accountId: string }
  | { purpose: 'pending-blog-selection'; userId: string; provider: string; accountId: string };

export interface EncryptedTokenPayload {
  access_token: string;
  refresh_token?: string;
  token_type?: string;
  expiry_date?: number;
  [key: string]: unknown;
}

function getEncryptionKey(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY;

  if (!raw) {
    throw new Error('TOKEN_ENCRYPTION_KEY is not defined');
  }

  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error('TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes (AES-256)');
  }

  return key;
}

function aadOf(context: TokenEncryptionContext): Buffer {
  const { purpose, userId } = context;
  const provider = 'provider' in context ? context.provider : '';
  const accountId = 'accountId' in context ? context.accountId : '';
  return Buffer.from(JSON.stringify([VERSION, purpose, userId, provider, accountId]), 'utf-8');
}

function requireContextField(condition: boolean, field: string): void {
  if (!condition) {
    throw new Error(`Token encryption context requires a non-empty ${field}`);
  }
}

function validateContext(context: TokenEncryptionContext, requireAccount: boolean): void {
  const purpose: string = context.purpose;
  requireContextField(typeof purpose === 'string' && purpose !== '', 'purpose');
  requireContextField(typeof context.userId === 'string' && context.userId !== '', 'userId');
  const provider = 'provider' in context ? context.provider : undefined;
  const accountId = 'accountId' in context ? context.accountId : undefined;
  if (requireAccount) {
    requireContextField(typeof provider === 'string' && provider !== '', 'provider');
    requireContextField(typeof accountId === 'string' && accountId !== '', 'accountId');
  } else {
    requireContextField(provider === undefined || (typeof provider === 'string' && provider !== ''), 'provider');
    requireContextField(accountId === undefined || (typeof accountId === 'string' && accountId !== ''), 'accountId');
  }
}

function encryptPlaintext(plaintext: string, context: TokenEncryptionContext, requireAccount: boolean): string {
  validateContext(context, requireAccount);
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  cipher.setAAD(aadOf(context));

  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf-8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    VERSION,
    iv.toString('base64url'),
    authTag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

function decryptPlaintext(encrypted: string, key: Buffer, context: TokenEncryptionContext): string {
  const parts = encrypted.split('.');
  const version = parts[0];

  if (parts.length !== 4 || (version !== VERSION && version !== LEGACY_VERSION)) {
    throw new Error('Invalid encrypted token format or version');
  }

  const [, ivB64, tagB64, payloadB64] = parts;
  const authTag = Buffer.from(tagB64, 'base64url');
  if (authTag.length !== AUTH_TAG_LENGTH) {
    throw new Error('Invalid auth tag length');
  }

  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, 'base64url'), {
    authTagLength: AUTH_TAG_LENGTH,
  });
  if (version === VERSION) {
    decipher.setAAD(aadOf(context));
  }
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payloadB64, 'base64url')),
    decipher.final(),
  ]);

  return decrypted.toString('utf-8');
}

function parseDecryptedObject(plaintext: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(plaintext);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Decrypted payload is not an object');
  }
  return parsed as Record<string, unknown>;
}

export function encryptTokens(payload: EncryptedTokenPayload, context: AccountTokenEncryptionContext): string {
  return encryptPlaintext(JSON.stringify(payload), context, true);
}

export class TokenDecryptError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'TokenDecryptError';
    if (options?.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export function decryptTokens(encrypted: string, context: AccountTokenEncryptionContext): EncryptedTokenPayload {
  const key = getEncryptionKey();
  validateContext(context, true);
  try {
    return parseDecryptedObject(decryptPlaintext(encrypted, key, context)) as EncryptedTokenPayload;
  } catch (error) {
    throw new TokenDecryptError(
      error instanceof Error ? error.message : 'Failed to decrypt stored tokens',
      { cause: error },
    );
  }
}

export function createOAuthNonceBinding(userId: string, nonce: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(`${userId}.${nonce}`, 'utf-8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

export function verifyOAuthNonceBinding(userId: string, nonce: string, binding: string): boolean {
  const key = getEncryptionKey();
  const sealed = Buffer.from(binding, 'base64url');
  if (sealed.length <= 28) return false;
  const decipher = crypto.createDecipheriv(ALGORITHM, key, sealed.subarray(0, 12));
  decipher.setAuthTag(sealed.subarray(12, 28));
  let plaintext: string;
  try {
    plaintext = Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf-8');
  } catch {
    return false;
  }
  const expected = Buffer.from(`${userId}.${nonce}`, 'utf-8');
  const actual = Buffer.from(plaintext, 'utf-8');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function encryptJson(payload: Record<string, unknown>, context: TokenEncryptionContext): string {
  return encryptPlaintext(JSON.stringify(payload), context, false);
}

export function decryptJson(encrypted: string, context: TokenEncryptionContext): Record<string, unknown> {
  const key = getEncryptionKey();
  validateContext(context, false);
  try {
    return parseDecryptedObject(decryptPlaintext(encrypted, key, context));
  } catch (error) {
    throw new TokenDecryptError(
      error instanceof Error ? error.message : 'Failed to decrypt stored data',
      { cause: error },
    );
  }
}