import { describe, expect, it } from 'vitest';
import { normalizeR2Endpoint, r2BucketUrl, r2EndpointOrigin } from '@/lib/storage/r2-endpoint';

describe('r2 endpoint', () => {
  it('leaves the Cloudflare bucket URL unchanged when the endpoint is unset', () => {
    expect(r2BucketUrl(undefined, 'acct123', 'videos')).toBe('https://acct123.r2.cloudflarestorage.com/videos');
    expect(r2BucketUrl('   ', 'acct123', 'other')).toBe('https://acct123.r2.cloudflarestorage.com/other');
    expect(r2EndpointOrigin(undefined)).toBeNull();
    expect(r2EndpointOrigin('   ')).toBeNull();
  });

  it('builds a path-style bucket URL from the endpoint and drops trailing slashes', () => {
    expect(r2BucketUrl('http://127.0.0.1:9000', undefined, 'videos')).toBe('http://127.0.0.1:9000/videos');
    expect(r2BucketUrl('http://127.0.0.1:9000///', 'ignored', 'videos')).toBe('http://127.0.0.1:9000/videos');
    expect(normalizeR2Endpoint('http://minio.internal/s3/')).toBe('http://minio.internal/s3');
  });

  it('exposes only the origin of an http(s) endpoint for the content security policy', () => {
    expect(r2EndpointOrigin('http://127.0.0.1:9000/')).toBe('http://127.0.0.1:9000');
    expect(r2EndpointOrigin('https://minio.example.com/bucket')).toBe('https://minio.example.com');
    expect(r2EndpointOrigin('http://user:pass@127.0.0.1:9000')).toBeNull();
    expect(r2EndpointOrigin('not a url')).toBeNull();
    expect(r2EndpointOrigin('javascript:alert(1)')).toBeNull();
  });
});
