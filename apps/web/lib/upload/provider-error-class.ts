import type { SocialProvider } from '@/lib/contracts/providers';
import { SOCIAL_PROVIDERS } from '@/lib/contracts/providers';
import type { UploadAccountErrorCode } from '@/lib/upload/account-error-codes';

type ProviderErrorClass =
  | 'upload_limit'
  | 'transient'
  | 'auth'
  | 'content_rejected'
  | 'account_suspended'
  | 'insufficient_scopes'
  | 'invalid_site_url'
  | 'unknown';

export interface ClassifiedProviderError {
  code: UploadAccountErrorCode;
  errorClass: ProviderErrorClass;
  requiresUser: boolean;
}

export interface ProviderErrorInput {
  message: string;
  status?: number;
  providerCode?: number;
}

export interface ProviderErrorCatalog {
  uploadLimit: readonly string[];
  auth: readonly string[];
  content: readonly string[];
  transient: readonly string[];
  rateLimitCodes: readonly number[];
  contentCodes: readonly number[];
}

const META_RATE_LIMIT_CODES = [4, 17, 32, 613] as const;
const META_POLICY_CODES = [368] as const;

export const PROVIDER_ERROR_CATALOGS: Record<SocialProvider, ProviderErrorCatalog> = {
  youtube: {
    uploadLimit: ['uploadLimitExceeded', 'quotaExceeded', 'rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded'],
    auth: ['authError', 'invalidCredentials', 'insufficientPermissions', 'youtubeSignupRequired', 'accountClosed', 'authenticatedUserAccountSuspended'],
    content: ['invalidTags', 'invalidTitle', 'invalidDescription', 'invalidCategoryId', 'mediaBodyRequired', 'videoTooLong', 'uploadRejected', 'invalidFilename'],
    transient: ['backendError', 'internalError'],
    rateLimitCodes: [],
    contentCodes: [],
  },
  instagram: {
    uploadLimit: [],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: META_RATE_LIMIT_CODES,
    contentCodes: META_POLICY_CODES,
  },
  bluesky: {
    uploadLimit: ['RateLimitExceeded'],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: [],
    contentCodes: [],
  },
  linkedin: {
    uploadLimit: [],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: [],
    contentCodes: [],
  },
  threads: {
    uploadLimit: [],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: META_RATE_LIMIT_CODES,
    contentCodes: META_POLICY_CODES,
  },
  facebook: {
    uploadLimit: [],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: META_RATE_LIMIT_CODES,
    contentCodes: META_POLICY_CODES,
  },
  pinterest: {
    uploadLimit: [],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: [],
    contentCodes: [],
  },
  '3speak': {
    uploadLimit: [],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: [],
    contentCodes: [],
  },
  rumble: {
    uploadLimit: [],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: [],
    contentCodes: [],
  },
  fanvue: {
    uploadLimit: [],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: [],
    contentCodes: [],
  },
  telegram: {
    uploadLimit: [],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: [],
    contentCodes: [],
  },
  tumblr: {
    uploadLimit: ['rate_limit_exceeded', 'rate_limited'],
    auth: ['invalid_grant', 'invalid_token', 'revoked', 'unauthorized'],
    content: ['content_rejected', 'invalid_content', 'invalid_media'],
    transient: ['transient'],
    rateLimitCodes: [],
    contentCodes: [],
  },
  ghost: {
    uploadLimit: [],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: [],
    contentCodes: [],
  },
  wordpress: {
    uploadLimit: [],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: [],
    contentCodes: [],
  },
  blogger: {
    uploadLimit: ['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'quotaExceeded', 'RATE_LIMIT_EXCEEDED', 'RESOURCE_EXHAUSTED', 'QUOTA_EXCEEDED'],
    auth: ['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'invalid_grant', 'invalid_token'],
    content: ['invalid', 'INVALID_ARGUMENT', 'badRequest'],
    transient: ['backendError', 'internalError', 'UNAVAILABLE'],
    rateLimitCodes: [],
    contentCodes: [],
  },
  devto: {
    uploadLimit: [],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: [],
    contentCodes: [],
  },
  mastodon: {
    uploadLimit: ['rate_limited'],
    auth: ['unauthorized', 'invalid_token'],
    content: ['content_rejected', 'validation_failed', 'text_too_long', 'media_not_allowed'],
    transient: ['transient', 'media_processing_timeout'],
    rateLimitCodes: [],
    contentCodes: [],
  },
  hashnode: {
    uploadLimit: [],
    auth: [],
    content: [],
    transient: [],
    rateLimitCodes: [],
    contentCodes: [],
  },
};

const UPLOAD_LIMIT_PHRASE = /rate limit|quota exceeded|too many requests|upload limit/i;
const AUTH_PHRASE = /invalid_grant|token expired|token has been revoked|token revoked|invalid credentials|revoked permission/i;
const TRANSIENT_PHRASE = /timed out|timeout|econnreset|etimedout|econnrefused|socket hang up|fetch failed|network error|EAI_AGAIN/i;
const CONTENT_PHRASES: readonly RegExp[] = [
  /exceeds the /i,
  /character/i,
  /too long/i,
  /invalid media/i,
  /unsupported format/i,
  /unsupported media/i,
  /unsupported file/i,
  /policy/i,
  /community guidelines/i,
  /must be a video/i,
  /is required/i,
];

function isDigit(char: string): boolean {
  return char >= '0' && char <= '9';
}

function isLetter(char: string): boolean {
  return (char >= 'A' && char <= 'Z') || (char >= 'a' && char <= 'z');
}

function sizedUnit(upper: string, unit: string): boolean {
  let start = 0;
  while (start < upper.length) {
    const at = upper.indexOf(unit, start);
    if (at < 0) return false;
    const before = at > 0 ? upper.charAt(at - 1) : '';
    const earlier = at > 1 ? upper.charAt(at - 2) : '';
    const after = upper.charAt(at + unit.length);
    const digitThenUnit = isDigit(before);
    const digitSpaceUnit = before === ' ' && isDigit(earlier);
    const endsToken = after === '' || !isLetter(after);
    if ((digitThenUnit || digitSpaceUnit) && endsToken) return true;
    start = at + unit.length;
  }
  return false;
}

function hasByteLimit(message: string): boolean {
  const upper = message.toUpperCase();
  return sizedUnit(upper, 'MB') || sizedUnit(upper, 'GB');
}

function tokens(pick: (catalog: ProviderErrorCatalog) => readonly string[]): readonly string[] {
  const found: string[] = [];
  for (const provider of SOCIAL_PROVIDERS) {
    for (const token of pick(PROVIDER_ERROR_CATALOGS[provider])) {
      if (!found.includes(token)) found.push(token);
    }
  }
  return found;
}

function codes(pick: (catalog: ProviderErrorCatalog) => readonly number[]): ReadonlySet<number> {
  const found = new Set<number>();
  for (const provider of SOCIAL_PROVIDERS) {
    for (const code of pick(PROVIDER_ERROR_CATALOGS[provider])) found.add(code);
  }
  return found;
}

const UPLOAD_LIMIT_TOKENS = tokens((catalog) => catalog.uploadLimit);
const AUTH_TOKENS = tokens((catalog) => catalog.auth);
const CONTENT_TOKENS = tokens((catalog) => catalog.content);
const TRANSIENT_TOKENS = tokens((catalog) => catalog.transient);
const RATE_LIMIT_CODES = codes((catalog) => catalog.rateLimitCodes);
const CONTENT_CODES = codes((catalog) => catalog.contentCodes);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasToken(message: string, token: string): boolean {
  const pattern = new RegExp(`(?:^|[^A-Za-z0-9_])${escapeRegExp(token)}(?:$|[^A-Za-z0-9_])`);
  return pattern.test(message);
}

function hasAnyToken(message: string, list: readonly string[]): boolean {
  return list.some((token) => hasToken(message, token));
}

function uploadLimit(): ClassifiedProviderError {
  return { code: 'upload_limit', errorClass: 'upload_limit', requiresUser: false };
}

function transient(): ClassifiedProviderError {
  return { code: 'transient', errorClass: 'transient', requiresUser: false };
}

function auth(): ClassifiedProviderError {
  return { code: 'token_expired', errorClass: 'auth', requiresUser: true };
}

function contentRejected(): ClassifiedProviderError {
  return { code: 'content_rejected', errorClass: 'content_rejected', requiresUser: true };
}

const ACCOUNT_SUSPENDED = /account.*\bsuspended\b|\bsuspended\b.*account|authenticatedUserAccountSuspended/i;
const INSUFFICIENT_SCOPES =
  /insufficient (authentication )?scopes?|insufficient.*permission|insufficientPermissions/i;

function accountSuspended(): ClassifiedProviderError {
  return { code: 'account_suspended', errorClass: 'account_suspended', requiresUser: true };
}

function insufficientScopes(): ClassifiedProviderError {
  return { code: 'insufficient_scopes', errorClass: 'insufficient_scopes', requiresUser: true };
}

function unknown(): ClassifiedProviderError {
  return { code: 'publish_rejected', errorClass: 'unknown', requiresUser: false };
}

function fromStatus(status: number | undefined): ClassifiedProviderError {
  if (status === 429) return uploadLimit();
  if (status === 401) return auth();
  if (status === 408 || (status !== undefined && status >= 500)) return transient();
  if (status !== undefined && status >= 400 && status < 500) return unknown();
  return transient();
}

function statusDecides(status: number | undefined): boolean {
  return status === 401 || status === 408 || status === 429 || (status !== undefined && status >= 500);
}

export function classifyProviderError(input: ProviderErrorInput): ClassifiedProviderError {
  const codeText = typeof input.providerCode === 'string' ? input.providerCode : '';
  if (ACCOUNT_SUSPENDED.test(input.message) || ACCOUNT_SUSPENDED.test(codeText)) return accountSuspended();
  if (INSUFFICIENT_SCOPES.test(input.message) || INSUFFICIENT_SCOPES.test(codeText)) return insufficientScopes();
  if (statusDecides(input.status)) return fromStatus(input.status);
  const message = input.message;
  if (input.providerCode !== undefined && RATE_LIMIT_CODES.has(input.providerCode)) return uploadLimit();
  if (input.providerCode !== undefined && CONTENT_CODES.has(input.providerCode)) return contentRejected();
  if (hasAnyToken(message, UPLOAD_LIMIT_TOKENS) || UPLOAD_LIMIT_PHRASE.test(message)) return uploadLimit();
  if (hasAnyToken(message, AUTH_TOKENS) || AUTH_PHRASE.test(message)) return auth();
  if (hasAnyToken(message, TRANSIENT_TOKENS) || TRANSIENT_PHRASE.test(message)) return transient();
  if (hasAnyToken(message, CONTENT_TOKENS) || hasByteLimit(message) || CONTENT_PHRASES.some((pattern) => pattern.test(message))) return contentRejected();
  return fromStatus(input.status);
}
