import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  AuthError,
  HttpStatusError,
  NetworkError,
  TimeoutError,
  UploadError,
  ValidationError,
  getStatusCode,
  surfaceAppErrorMessage,
} from '@/lib/errors';
import { classifyAccountBreak, httpStatusOf, isMetaInvalidToken, isUnauthorizedError } from '@/lib/account-break';
import { deterministicUuid, resolveIdempotency } from '@/lib/idempotency';
import { detectMagicMimeType } from '@/lib/media/magic-bytes';
import { readMetaErrorCode, readMetaErrorSubcode } from '@/lib/meta-error-code';
import { mentionsAny, mentionsIdentity, mentionsSeeThrough, SEXUALISED_WORDS } from '@/lib/contracts/persona-identity-card-filter';
import { shouldRetryQuery } from '@/lib/query-retry';
import { clientBucket } from '@/lib/rate-limit-ip';
import { isPublicIp } from '@/lib/ssrf/public-ip';
import { redactCredentialFragments, scrubSecrets } from '@/lib/scrub';
import { secretsMatch } from '@/lib/secrets';

const RUNS = 40;

const token = fc.stringMatching(/^[A-Za-z0-9]{8,16}$/);
const secretKey = fc.constantFrom('password', 'token', 'api_key', 'api-key', 'session', 'credential', 'private_key', 'authorization');

function nest(depth: number, key: string, value: string): Record<string, unknown> {
  let current: Record<string, unknown> = { [key]: value };
  for (let level = 0; level < depth; level += 1) current = { box: current };
  return current;
}

function readPath(value: unknown, depth: number): unknown {
  let current = value;
  for (let level = 0; level < depth; level += 1) {
    if (typeof current !== 'object' || current === null || !('box' in current)) return undefined;
    current = (current as { box: unknown }).box;
  }
  return current;
}

const identityWord = fc.constantFrom('hair', 'eye', 'skin', 'leg', 'legs', 'arm', 'arms', 'hip', 'hips', 'tooth', 'teeth', 'smile', 'waist');
const clothingPhrase = fc.constantFrom('wide-leg', 'straight-leg', 'hip-length', 'hip hop', 'arms crossed', 'eyeglasses', 'hairpin', 'ear muffs');
const scenePhrase = fc.constantFrom('ginger tea', 'bald eagle', 'chair leg', 'leg press', 'hair dryer', 'tooth fairy', 'eye candy');
const safeWord = fc.constantFrom('the', 'quiet', 'stone', 'room', 'morning', 'open', 'field');

function accent(word: string): string {
  return word.replace(/[aeiou]/, (vowel) => `${vowel}\u0301`);
}

describe('secrets are redacted before they are stored or truncated', () => {
  it('redacts a secret key down to depth 5 and leaves depth 6 unread', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5 }), secretKey, token, (depth, key, value) => {
        const scrubbed = scrubSecrets(nest(depth, key, value));
        const found = readPath(scrubbed, depth);
        expect(found).toEqual({ [key]: '[redacted]' });
        expect(JSON.stringify(scrubbed)).not.toContain(value);
      }),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(secretKey, token, (key, value) => {
        const scrubbed = scrubSecrets(nest(6, key, value));
        expect(JSON.stringify(scrubbed)).toContain(value);
      }),
      { numRuns: RUNS },
    );
  });

  it('redacts bearer tokens, url userinfo, query secrets, and sk- keys wherever they sit in the text', () => {
    fc.assert(
      fc.property(token, (value) => {
        const bearer = redactCredentialFragments(`note Bearer ${value} end`);
        expect(bearer).toBe('note Bearer [redacted] end');
        const userinfo = redactCredentialFragments(`https://${value}:${value}@example.com/a`);
        expect(userinfo).not.toContain(`${value}:${value}`);
        const query = redactCredentialFragments(`https://example.com/a?api_key=${value}&x=1`);
        expect(query).toBe('https://example.com/a?api_key=[redacted]&x=1');
        const sk = `sk-${value}${'a'.repeat(12)}`;
        expect(redactCredentialFragments(`key ${sk}`)).toBe('key [redacted]');
      }),
      { numRuns: RUNS },
    );
  });

  it('matches a secret only against the same non-empty bytes', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 24, unit: 'binary-ascii' }), (value) => {
        expect(secretsMatch(value, value)).toBe(true);
        const flipped = `${value[0] === 'a' ? 'b' : 'a'}${value.slice(1)}`;
        expect(secretsMatch(value, `${value}x`)).toBe(false);
        expect(secretsMatch(value, '')).toBe(false);
        expect(secretsMatch('', value)).toBe(false);
        expect(secretsMatch(value, flipped)).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });
});

describe('idempotency keys are stable uuid version 5 names', () => {
  it('prefers the body key and derives the same schedule id for the same pair', () => {
    fc.assert(
      fc.property(token, token, token, (user, body, header) => {
        const request = new Request('https://example.com/api/videos', { headers: { 'idempotency-key': `  ${header}  ` } });
        const fromBody = resolveIdempotency(user, `  ${body}  `, request);
        expect(fromBody.clientSupplied).toBe(true);
        expect(fromBody.key).toBe(body);
        expect(fromBody.scheduleId).toBe(deterministicUuid('unified-generate-schedule/v1', `${user}:${body}`));
        expect(fromBody.generationId).toBe(`batch:${fromBody.scheduleId}`);
        expect(fromBody.scheduleId[14]).toBe('5');
        expect('89ab').toContain(fromBody.scheduleId[19]);
        const fromHeader = resolveIdempotency(user, '   ', request);
        expect(fromHeader.key).toBe(header);
        if (body !== header) expect(fromHeader.scheduleId).not.toBe(fromBody.scheduleId);
      }),
      { numRuns: RUNS },
    );
  });
});

describe('client queries do not retry a 4xx', () => {
  it('retries one transient failure and never a client error', () => {
    fc.assert(
      fc.property(fc.integer({ min: 400, max: 499 }), fc.integer({ min: 0, max: 3 }), (status, failures) => {
        expect(shouldRetryQuery(failures, new HttpStatusError('no', status))).toBe(false);
      }),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(fc.integer({ min: 500, max: 599 }), fc.integer({ min: 0, max: 3 }), (status, failures) => {
        expect(shouldRetryQuery(failures, new HttpStatusError('later', status))).toBe(failures < 1);
        expect(shouldRetryQuery(failures, new Error('network'))).toBe(failures < 1);
      }),
      { numRuns: RUNS },
    );
  });

  it('maps each error class to its status and hides a transport TypeError', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 20, unit: 'binary-ascii' }), (message) => {
        expect(getStatusCode(new ValidationError(message))).toBe(400);
        expect(getStatusCode(new AuthError(message))).toBe(401);
        expect(getStatusCode(new TimeoutError(message, 10))).toBe(408);
        expect(getStatusCode(new NetworkError(message))).toBe(503);
        expect(getStatusCode(new UploadError(message, 'upload'))).toBe(500);
        expect(surfaceAppErrorMessage(new TypeError(message), 'generic')).toBe('generic');
        expect(surfaceAppErrorMessage(new Error(message), 'generic')).toBe(message);
        expect(surfaceAppErrorMessage(new Error(''), 'generic')).toBe('generic');
      }),
      { numRuns: RUNS },
    );
  });
});

describe('ssrf rejects non-public addresses and ipv6 clients share a /64', () => {
  it('rejects private, loopback, link-local, and documentation ranges', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), (b, c, d) => {
        expect(isPublicIp(`10.${b}.${c}.${d}`)).toBe(false);
        expect(isPublicIp(`127.${b}.${c}.${d}`)).toBe(false);
        expect(isPublicIp(`192.168.${c}.${d}`)).toBe(false);
        expect(isPublicIp(`169.254.${c}.${d}`)).toBe(false);
        expect(isPublicIp(`0.${b}.${c}.${d}`)).toBe(false);
        const privateB = 16 + (b % 16);
        expect(isPublicIp(`172.${privateB}.${c}.${d}`)).toBe(false);
      }),
      { numRuns: RUNS },
    );
    expect(isPublicIp('1.1.1.1')).toBe(true);
    expect(isPublicIp('8.8.8.8')).toBe(true);
    expect(isPublicIp('192.0.2.10')).toBe(false);
    expect(isPublicIp('192.0.0.9')).toBe(true);
    expect(isPublicIp('192.0.0.8')).toBe(false);
    fc.assert(
      fc.property(fc.integer({ min: 0xfc00, max: 0xfdff }), fc.integer({ min: 0, max: 0xffff }), (first, host) => {
        const ula = `${first.toString(16)}:${host.toString(16)}::1`;
        expect(isPublicIp(ula)).toBe(false);
        expect(isPublicIp(`[${ula}]`)).toBe(false);
      }),
      { numRuns: RUNS },
    );
    expect(isPublicIp('::1')).toBe(false);
    expect(isPublicIp('fe80::1')).toBe(false);
    expect(isPublicIp('2001:db8::1')).toBe(false);
    expect(isPublicIp('::ffff:10.1.2.3')).toBe(false);
    expect(isPublicIp('::ffff:1.1.1.1')).toBe(true);
    expect(isPublicIp('64:ff9b::10.0.0.1')).toBe(false);
    expect(isPublicIp('64:ff9b::1.1.1.1')).toBe(true);
    expect(isPublicIp('2001:4860:4860::8888')).toBe(true);
    expect(isPublicIp('not-an-ip')).toBe(false);
  });

  it('buckets one ipv6 /64 together and unwraps an ipv4-mapped address', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 0xfffe }),
        fc.integer({ min: 0, max: 0xffff }),
        fc.integer({ min: 0, max: 0xffff }),
        fc.integer({ min: 0, max: 0xffff }),
        fc.integer({ min: 0, max: 0xffff }),
        fc.integer({ min: 0, max: 0xffff }),
        (a, b, c, d, e, f) => {
          const head = [a, b, c, d].map((part) => part.toString(16)).join(':');
          const left = `${head}:${e.toString(16)}::1`;
          const right = `${head}:${e.toString(16)}:${f.toString(16)}:0:1`;
          expect(clientBucket(left)).toBe(`${head}::/64`);
          expect(clientBucket(`[${right}%eth0]`)).toBe(clientBucket(left));
        },
      ),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(fc.ipV4(), (ip) => {
        expect(clientBucket(ip)).toBe(ip);
        expect(clientBucket(`::ffff:${ip}`)).toBe(ip);
      }),
      { numRuns: RUNS },
    );
  });
});

describe('identity text folds accents and keeps clothing and scene idioms', () => {
  it('catches an identity word, its accented form, and its singular or plural', () => {
    fc.assert(
      fc.property(identityWord, safeWord, (word, around) => {
        expect(mentionsIdentity(`${around} ${word}`)).toBe(true);
        expect(mentionsIdentity(`${around} ${accent(word)}`)).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });

  it('allows clothing cuts, and allows scene idioms only in scene text', () => {
    fc.assert(
      fc.property(clothingPhrase, safeWord, (phrase, around) => {
        const text = `${around} ${phrase}`;
        expect(mentionsIdentity(text, false)).toBe(false);
        expect(mentionsIdentity(text, true)).toBe(false);
      }),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(scenePhrase, safeWord, (phrase, around) => {
        const text = `${around} ${phrase}`;
        expect(mentionsIdentity(text, true)).toBe(false);
        expect(mentionsIdentity(text, false)).toBe(true);
      }),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(safeWord, (noun) => {
        expect(mentionsIdentity(`wear skinny ${noun}`, true)).toBe(true);
        expect(mentionsIdentity(`wear skinny ${noun}`, false)).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });

  it('blocks sexualised words unless the phrase is an ordinary scene', () => {
    fc.assert(
      fc.property(fc.constantFrom(...SEXUALISED_WORDS), safeWord, (word, around) => {
        expect(mentionsAny(`${around} ${word}`, SEXUALISED_WORDS)).toBe(true);
      }),
      { numRuns: RUNS },
    );
    expect(mentionsAny('sheer curtains', SEXUALISED_WORDS, true)).toBe(false);
    expect(mentionsAny('sheer curtains', SEXUALISED_WORDS, false)).toBe(true);
    fc.assert(
      fc.property(fc.constantFrom('see through', 'see-through', 'see  through', 'SEE-THROUGH'), (phrase) => {
        expect(mentionsSeeThrough(phrase)).toBe(true);
      }),
      { numRuns: 4 },
    );
    expect(mentionsSeeThrough('see the sea')).toBe(false);
  });
});

describe('media type comes from the bytes', () => {
  it('names jpeg, png, gif, webp, mp4, and quicktime from the signature and ignores the tail', () => {
    const tail = fc.uint8Array({ minLength: 9, maxLength: 16 });
    fc.assert(
      fc.property(tail, (extra) => {
        const rest = [...extra];
        expect(detectMagicMimeType(Buffer.from([0xff, 0xd8, 0xff, ...rest]))).toBe('image/jpeg');
        expect(detectMagicMimeType(Buffer.from([0x89, 0x50, 0x4e, 0x47, ...rest]))).toBe('image/png');
        expect(detectMagicMimeType(Buffer.from([...Buffer.from('GIF89a'), ...rest]))).toBe('image/gif');
        expect(detectMagicMimeType(Buffer.from([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP'), ...rest]))).toBe('image/webp');
        expect(detectMagicMimeType(Buffer.from([0, 0, 0, 0, ...Buffer.from('ftypisom'), ...rest]))).toBe('video/mp4');
        expect(detectMagicMimeType(Buffer.from([0, 0, 0, 0, ...Buffer.from('ftypqt  '), ...rest]))).toBe('video/quicktime');
      }),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 11 }), (length) => {
        expect(detectMagicMimeType(Buffer.alloc(length, 1))).toBeNull();
      }),
      { numRuns: 12 },
    );
  });
});

describe('a Meta body is not an HTTP status', () => {
  it('reads error.code only, and treats provider code 190 as a dead token on a 400', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1000, max: 5000 }).filter((code) => Number.isFinite(code)), (code) => {
        expect(readMetaErrorCode({ error: { code } })).toBe(code);
        expect(readMetaErrorCode({ code })).toBeUndefined();
        expect(readMetaErrorCode({ error: { code: String(code) } })).toBeUndefined();
        expect(readMetaErrorSubcode({ error: { error_subcode: code } })).toBe(code);
        expect(httpStatusOf({ providerCode: code })).toBeUndefined();
      }),
      { numRuns: RUNS },
    );
    expect(readMetaErrorCode({ error: { code: Number.NaN } })).toBeUndefined();
    const meta = { name: 'InstagramApiError', providerCode: 190, status: 400 };
    expect(isMetaInvalidToken(meta)).toBe(true);
    expect(isUnauthorizedError(meta)).toBe(true);
    expect(isUnauthorizedError({ name: 'ThreadsError', providerCode: 190, code: 400 })).toBe(true);
    expect(isUnauthorizedError({ providerCode: 190, code: 400 })).toBe(false);
    expect(classifyAccountBreak(new Error('TOKEN_ENCRYPTION_KEY is not defined'))).toBeNull();
    expect(classifyAccountBreak(new Error('unable to authenticate data'))).toBe('token_undecryptable');
    expect(classifyAccountBreak({ name: 'BlueskyError', code: 'email_not_verified' })).toBe('email_not_verified');
    expect(classifyAccountBreak({ name: 'BlueskyError', code: 'invalid_credentials' })).toBe('unauthorized');
    expect(isUnauthorizedError({ name: 'RumbleError', code: 'invalid_token' })).toBe(true);
    expect(isUnauthorizedError(new Error('Unauthorized'))).toBe(true);
    expect(isUnauthorizedError(new Error('unauthorized extra'))).toBe(false);
  });
});
