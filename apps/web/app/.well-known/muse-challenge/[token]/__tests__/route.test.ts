import { afterEach, describe, expect, it } from 'vitest';
import { GET } from '../route';

const ENV_KEY = 'MUSE_CHALLENGE_TOKEN';
const TOKEN = 'c899c976473e6a2606ab3205d74f9044d57cf10136912cf4e34d156072a179f9';
const previous = process.env[ENV_KEY];

function context(token: string) {
  return { params: Promise.resolve({ token }) };
}

afterEach(() => {
  if (previous === undefined) delete process.env[ENV_KEY];
  else process.env[ENV_KEY] = previous;
});

describe('GET /.well-known/muse-challenge/[token]', () => {
  it('returns the exact challenge line as plain text', async () => {
    process.env[ENV_KEY] = TOKEN;
    const response = await GET(new Request('https://post-engineer.com/'), context(TOKEN));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe(`muse-challenge=${TOKEN}`);
  });

  it('trims whitespace around the configured token', async () => {
    process.env[ENV_KEY] = `  ${TOKEN}\n`;
    const response = await GET(new Request('https://post-engineer.com/'), context(TOKEN));
    expect(await response.text()).toBe(`muse-challenge=${TOKEN}`);
  });

  it('answers 404 when the challenge is not configured', async () => {
    delete process.env[ENV_KEY];
    const response = await GET(new Request('https://post-engineer.com/'), context(TOKEN));
    expect(response.status).toBe(404);
  });

  it('answers 404 for a different token on a configured host', async () => {
    process.env[ENV_KEY] = TOKEN;
    const response = await GET(new Request('https://post-engineer.com/'), context('deadbeef'));
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain(TOKEN);
  });
});
