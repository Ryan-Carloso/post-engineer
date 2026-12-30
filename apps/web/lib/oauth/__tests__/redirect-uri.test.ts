import { describe, it, expect } from 'vitest';
import { redirectUriAllowed, clientRedirectUrl, redirectDestination } from '../redirect-uri';

const UNSAFE = [
  'javascript:alert(1)',
  "javascript:document.title='x';/*",
  'data:text/html,x',
  'http://evil.example/cb',
  'https://ok.example/cb#frag',
  'ftp://ok.example/cb',
  'not a url',
  '',
];

describe('redirectUriAllowed', () => {
  it.each(UNSAFE)('rejects %j', (value) => {
    expect(redirectUriAllowed(value)).toBe(false);
  });

  it.each([
    'https://ok.example/cb',
    'http://localhost:3000/cb',
    'http://127.0.0.1/cb',
    'http://[::1]:8080/cb',
  ])('accepts %s', (value) => {
    expect(redirectUriAllowed(value)).toBe(true);
  });
});

describe('clientRedirectUrl', () => {
  it('appends the given params to an allowed redirect_uri', () => {
    const url = clientRedirectUrl('https://ok.example/cb?keep=1', {
      code: 'c',
      state: 's',
      error_description: undefined,
    });
    expect(url?.toString()).toBe('https://ok.example/cb?keep=1&code=c&state=s');
  });

  it('skips empty param values', () => {
    const url = clientRedirectUrl('https://ok.example/cb', { error: 'e', state: '' });
    expect(url?.toString()).toBe('https://ok.example/cb?error=e');
  });

  it.each(UNSAFE)('returns null for %j', (value) => {
    expect(clientRedirectUrl(value, { code: 'c', state: 's' })).toBeNull();
  });
});

describe('redirectDestination', () => {
  it.each([
    ['https://app.example.com/callback', { host: 'app.example.com', isLocal: false }],
    ['https://known.example@app.example.com/callback', { host: 'app.example.com', isLocal: false }],
    ['https://ex\u00e4mple.com/callback', { host: 'xn--exmple-cua.com', isLocal: false }],
    ['http://127.0.0.1:4321/callback', { host: '127.0.0.1:4321', isLocal: true }],
  ])('names the host of %s', (uri, expected) => {
    expect(redirectDestination(uri)).toEqual(expected);
  });

  it.each(['http://app.example.com/callback', 'not a url'])('has no destination for %s', (uri) => {
    expect(redirectDestination(uri)).toBeNull();
  });
});
