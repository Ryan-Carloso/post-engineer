import { describe, it, expect } from 'vitest';
import { UPLOAD_URL_PLACEHOLDER, redactCredentialFragments, redactUploadSessionUrls, scrubSecrets } from '@/lib/scrub';

describe('scrubSecrets', () => {
  it('redacts secret-bearing keys (case-insensitive), keeps the key', () => {
    const out = scrubSecrets({
      password: 'hunter2',
      apiKey: 'sk-123',
      Authorization: 'Bearer abc',
      accessToken: 'tok',
      safe: 'ok',
    });
    expect(out['password']).toBe('[redacted]');
    expect(out['apiKey']).toBe('[redacted]');
    expect(out['Authorization']).toBe('[redacted]');
    expect(out['accessToken']).toBe('[redacted]');
    expect(out['safe']).toBe('ok');
  });

  it('redacts nested records recursively', () => {
    const out = scrubSecrets({
      outer: { inner: { secret: 's', count: 3 } },
    })['outer'] as Record<string, unknown>;
    const inner = out['inner'] as Record<string, unknown>;
    expect(inner['secret']).toBe('[redacted]');
    expect(inner['count']).toBe(3);
  });

  it('redacts records inside arrays', () => {
    const out = scrubSecrets({
      items: [{ token: 't', n: 1 }, { n: 2 }],
    })['items'] as Record<string, unknown>[];
    expect(out[0]['token']).toBe('[redacted]');
    expect(out[0]['n']).toBe(1);
    expect(out[1]['n']).toBe(2);
  });

  it('redacts credential fragments inside nested message strings', () => {
    const token = 'sk-' + 'a'.repeat(24);
    const out = scrubSecrets({
      errors: [
        {
          code: 'VALIDATION_FAILED',
          message: `Invalid provider: "Bearer ${token}".`,
          field: 'publishing.providers',
        },
        { code: 'VALIDATION_FAILED', message: 'Invalid provider: "myspace".' },
      ],
      notes: [`leaked Bearer ${token} here`],
    });
    const errors = out['errors'] as Array<Record<string, unknown>>;
    expect(errors[0]['message']).toBe('Invalid provider: "Bearer [redacted]');
    expect(errors[0]['message']).not.toContain(token);
    expect(errors[1]['message']).toBe('Invalid provider: "myspace".');
    expect(out['notes']).toEqual(['leaked Bearer [redacted] here']);
  });

  it('keeps non-string values that are not secret-bearing', () => {
    const out = scrubSecrets({ count: 3, flag: true, nothing: null });
    expect(out).toEqual({ count: 3, flag: true, nothing: null });
  });

  it('does not mutate the input', () => {
    const input = { password: 'x', nested: { token: 'y' } };
    scrubSecrets(input);
    expect(input['password']).toBe('x');
    expect((input['nested'] as Record<string, unknown>)['token']).toBe('y');
  });
});

describe('redactUploadSessionUrls', () => {
  it('redacts a YouTube resumable session URI', () => {
    const text = 'PUT https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=AEnB2Uq failed';
    expect(redactUploadSessionUrls(text)).toBe(`PUT ${UPLOAD_URL_PLACEHOLDER} failed`);
  });

  it('redacts presigned storage and LinkedIn part URLs', () => {
    expect(redactUploadSessionUrls('https://r2.example/b/k.mp4?X-Amz-Expires=900&X-Amz-Signature=abc')).toBe(UPLOAD_URL_PLACEHOLDER);
    expect(redactUploadSessionUrls('https://www.linkedin.com/dms-uploads/sp/v2/D4E10AQ/uploadedVideo?ca=x')).toBe(UPLOAD_URL_PLACEHOLDER);
    expect(redactUploadSessionUrls('tus at https://uploads.3speak.tv/files/abc123')).toBe(`tus at ${UPLOAD_URL_PLACEHOLDER}`);
  });

  it('keeps ordinary links', () => {
    const text = 'published https://www.youtube.com/watch?v=abc and https://example.com/a';
    expect(redactUploadSessionUrls(text)).toBe(text);
  });

  it('is applied by redactCredentialFragments', () => {
    expect(redactCredentialFragments('see https://www.googleapis.com/upload/youtube/v3/videos?upload_id=x')).toBe(`see ${UPLOAD_URL_PLACEHOLDER}`);
  });
});
