import { afterEach, describe, expect, it } from 'vitest';
import { GET } from '../route';

const ENV_KEY = 'OPENAI_APPS_CHALLENGE';
const previous = process.env[ENV_KEY];

afterEach(() => {
  if (previous === undefined) delete process.env[ENV_KEY];
  else process.env[ENV_KEY] = previous;
});

describe('GET /.well-known/openai-apps-challenge', () => {
  it('returns the exact token as plain text', async () => {
    process.env[ENV_KEY] = 'oai-apps-abc123';
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('oai-apps-abc123');
  });

  it('trims whitespace around the configured token', async () => {
    process.env[ENV_KEY] = '  oai-apps-abc123\n';
    const response = await GET();
    expect(await response.text()).toBe('oai-apps-abc123');
  });

  it('answers 404 when the challenge is not configured', async () => {
    delete process.env[ENV_KEY];
    const response = await GET();
    expect(response.status).toBe(404);
  });
});
