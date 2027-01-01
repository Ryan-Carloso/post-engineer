import { describe, expect, it } from 'vitest';
import { PROD_AUTH_CALLBACK, resolveLoginRedirectUrl } from '@/lib/login-redirect';

const PROD = PROD_AUTH_CALLBACK;
const PREVIEW = 'post-engineer-git-fix-abc123-ryan-carlosos-projects.vercel.app';

describe('resolveLoginRedirectUrl', () => {
  it('returns a hosted preview to its own callback', () => {
    const origin = `https://${PREVIEW}`;
    expect(resolveLoginRedirectUrl(origin, null)).toBe(`${origin}/auth/callback`);
    expect(resolveLoginRedirectUrl(origin, '/posts')).toBe(
      `${origin}/auth/callback?next=${encodeURIComponent('/posts')}`,
    );
  });

  it('returns localhost to its own callback by default (#1460)', () => {
    const origin = 'http://localhost:9999';
    const callback = `${origin}/auth/callback`;
    expect(resolveLoginRedirectUrl(origin, '/posts')).toBe(
      `${callback}?next=${encodeURIComponent('/posts')}`,
    );
    expect(resolveLoginRedirectUrl(origin, null)).toBe(callback);
  });

  it('derives the 127.0.0.1 callback from that origin instead of a fixed port', () => {
    const origin = 'http://127.0.0.1:8787';
    const callback = `${origin}/auth/callback`;
    expect(resolveLoginRedirectUrl(origin, null)).toBe(callback);
    expect(resolveLoginRedirectUrl(origin, null)).not.toContain('localhost:3434');
  });

  it('uses the request origin for every other host and keeps a safe next path', () => {
    expect(resolveLoginRedirectUrl('https://posts.example.com', null)).toBe(
      'https://posts.example.com/auth/callback',
    );
    expect(resolveLoginRedirectUrl('https://posts.example.com', '/oauth/authorize?x=1')).toBe(
      `https://posts.example.com/auth/callback?next=${encodeURIComponent('/oauth/authorize?x=1')}`,
    );
    expect(resolveLoginRedirectUrl('https://attacker-app.vercel.app', null)).toBe(
      'https://attacker-app.vercel.app/auth/callback',
    );
  });

  it('matches the production callback exactly on post-engineer.com', () => {
    expect(resolveLoginRedirectUrl('https://post-engineer.com', null)).toBe(PROD);
    expect(resolveLoginRedirectUrl('https://post-engineer.com', '/oauth/authorize?x=1')).toBe(
      `${PROD}?next=${encodeURIComponent('/oauth/authorize?x=1')}`,
    );
  });

  it('falls back to the production callback when the origin is not a URL', () => {
    expect(resolveLoginRedirectUrl('null', null)).toBe(PROD);
    expect(resolveLoginRedirectUrl('null', '/oauth/authorize')).toBe(
      `${PROD}?next=${encodeURIComponent('/oauth/authorize')}`,
    );
  });
});
