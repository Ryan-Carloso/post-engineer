import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { readBoundedRegularFile } from '../../bounded-file-read.js';
import { parseRetryAfterSeconds, readApiFailure } from '../../errors.js';
import { redactSecretFromError } from '../../secret-redaction.js';

const RUNS = 30;

describe('an upstream error body stays bounded and structured', () => {
  it('keeps detail inside 200 characters and copies code, field, delivery, and the post url', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 400, unit: 'binary-ascii' }),
        fc.stringMatching(/^[A-Z0-9_]{3,24}$/),
        fc.stringMatching(/^[a-z]{1,12}$/),
        fc.webUrl({ validSchemes: ['https'] }),
        fc.boolean(),
        (message, code, field, postUrl, delivered) => {
          const body = JSON.stringify({ error: message, errors: [{ message }, { message: `${message} more` }], code, field, delivered, postUrl });
          const failure = readApiFailure(body);
          expect(failure.detail.length).toBeLessThanOrEqual(200);
          expect(failure.code).toBe(code);
          expect(failure.field).toBe(field);
          expect(failure.delivered).toBe(delivered);
          expect(failure.postUrl).toBe(postUrl);
        },
      ),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 400, unit: 'binary-ascii' }), (text) => {
        const raw = `plain ${text}`;
        const failure = readApiFailure(raw);
        expect(failure.detail.length).toBeLessThanOrEqual(200);
        expect(failure.detail).toBe(raw.slice(0, 200));
        expect(failure.code).toBeNull();
        expect(failure.delivered).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });

  it('parses a retry-after only when it is a non-negative integer', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 86_400 }), (seconds) => {
        expect(parseRetryAfterSeconds(`  ${seconds}  `)).toBe(seconds);
        expect(parseRetryAfterSeconds(`${seconds}.5`)).toBeNull();
        expect(parseRetryAfterSeconds(`-${seconds}`)).toBeNull();
      }),
      { numRuns: RUNS },
    );
    expect(parseRetryAfterSeconds(null)).toBeNull();
    expect(parseRetryAfterSeconds('soon')).toBeNull();
  });
});

describe('a secret leaves an error in every encoded form', () => {
  it('removes the raw secret, the percent-encoded secret, and the JSON-escaped secret', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z0-9]{6}$/), (secret) => {
        const error = redactSecretFromError(new Error(`bad ${secret}`), secret);
        expect(error.message).not.toContain(secret);
        expect(error.message).toContain('[redacted]');
      }),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z0-9]{4}$/), (stem) => {
        const secret = `${stem}@${stem}"${stem}`;
        const encoded = encodeURIComponent(secret);
        const json = JSON.stringify(secret).slice(1, -1);
        const error = redactSecretFromError(new Error(`${secret} ${encoded} ${json}`), secret);
        expect(error.message).not.toContain(secret);
        expect(error.message).not.toContain(encoded);
        expect(error.message).not.toContain(json);
      }),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 20, unit: 'binary-ascii' }), (message) => {
        expect(redactSecretFromError(new Error(message), '').message).toBe(message);
      }),
      { numRuns: RUNS },
    );
  });
});

describe('a local file read is bounded and regular', () => {
  it('returns a small file whole, refuses a larger one, and refuses a directory', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pe-prop-'));
    let index = 0;
    try {
      await fc.assert(
        fc.asyncProperty(fc.uint8Array({ minLength: 0, maxLength: 64 }), fc.integer({ min: 0, max: 64 }), async (bytes, max) => {
          const path = join(dir, `${index}.bin`);
          index += 1;
          await writeFile(path, bytes);
          const result = await readBoundedRegularFile(path, max);
          if (bytes.length > max) {
            expect(result.status).toBe('too-large');
          } else {
            expect(result).toEqual({ status: 'ok', buffer: Buffer.from(bytes) });
          }
        }),
        { numRuns: 12 },
      );
      expect((await readBoundedRegularFile(dir, 32)).status).toBe('not-file');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
