import { describe, expect, it } from 'vitest';
import { PROD_AUTH_CALLBACK, resolveLoginRedirectUrl } from '@/lib/login-redirect';

const PROD = PROD_AUTH_CALLBACK;
const PREVIEW = 'post-enginner-git-fix-abc123-ryan-carlosos-projects.vercel.app';

describe('resolveLoginRedirectUrl', () => {
  it('keeps an own Vercel preview relaying through the production callback', () => {
    const origin = `https://${PREVIEW}`;
    const previewCallback = `${origin}/auth/callback`;
    const relayed = `${PROD}?next=${encodeURIComponent(previewCallback)}`;
    expect(resolveLoginRedirectUrl(PREVIEW, origin, null, null)).toBe(relayed);
    expect(resolveLoginRedirectUrl(PREVIEW, origin, '/posts', 'https://relay.example/auth/callback')).toBe(relayed);
  });

  it('sends localhost through the relay only when one is set, using the request origin', () => {
    const origin = 'http://localhost:9999';
    const callback = `${origin}/auth/callback`;
    expect(resolveLoginRedirectUrl('localhost', origin, '/posts', null)).toBe(
      `${callback}?next=${encodeURIComponent('/posts')}`,
    );
    expect(resolveLoginRedirectUrl('localhost', origin, null, 'https://post-engineer.com/auth/callback/')).toBe(
      `${PROD}?next=${encodeURIComponent(callback)}`,
    );
  });

  it('derives the 127.0.0.1 callback from that origin instead of a fixed port', () => {
    const origin = 'http://127.0.0.1:8787';
    const callback = `${origin}/auth/callback`;
    expect(resolveLoginRedirectUrl('127.0.0.1', origin, null, null)).toBe(callback);
    expect(resolveLoginRedirectUrl('127.0.0.1', origin, null, 'https://post-engineer.com/auth/callback')).toBe(
      `${PROD}?next=${encodeURIComponent(callback)}`,
    );
    expect(resolveLoginRedirectUrl('127.0.0.1', origin, null, 'https://post-engineer.com/auth/callback')).not.toContain(
      'localhost:3434',
    );
  });

  it('uses the request origin for every other host and keeps a safe next path', () => {
    expect(resolveLoginRedirectUrl('posts.example.com', 'https://posts.example.com', null, null)).toBe(
      'https://posts.example.com/auth/callback',
    );
    expect(resolveLoginRedirectUrl('posts.example.com', 'https://posts.example.com', '/oauth/authorize?x=1', null)).toBe(
      `https://posts.example.com/auth/callback?next=${encodeURIComponent('/oauth/authorize?x=1')}`,
    );
    expect(resolveLoginRedirectUrl('attacker-app.vercel.app', 'https://attacker-app.vercel.app', null, null)).toBe(
      'https://attacker-app.vercel.app/auth/callback',
    );
  });

  it('matches the production callback exactly on post-engineer.com', () => {
    expect(resolveLoginRedirectUrl('post-engineer.com', 'https://post-engineer.com', null, 'https://evil.example')).toBe(PROD);
    expect(resolveLoginRedirectUrl('post-engineer.com', 'https://post-engineer.com', '/oauth/authorize?x=1', null)).toBe(
      `${PROD}?next=${encodeURIComponent('/oauth/authorize?x=1')}`,
    );
  });

  it('falls back to the production callback when the origin is not a URL', () => {
    expect(resolveLoginRedirectUrl('', 'null', null, null)).toBe(PROD);
    expect(resolveLoginRedirectUrl('', 'null', '/oauth/authorize', null)).toBe(
      `${PROD}?next=${encodeURIComponent('/oauth/authorize')}`,
    );
  });

  it('ignores a relay that is not an http(s) URL', () => {
    expect(resolveLoginRedirectUrl('localhost', 'http://localhost:3000', null, 'javascript:alert(1)')).toBe(
      'http://localhost:3000/auth/callback',
    );
    expect(resolveLoginRedirectUrl('localhost', 'http://localhost:3000', null, '   ')).toBe(
      'http://localhost:3000/auth/callback',
    );
  });
});
