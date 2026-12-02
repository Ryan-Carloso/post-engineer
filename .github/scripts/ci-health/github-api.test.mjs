import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { requestJson } from './github-api.mjs';

describe('requestJson', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('sends the bearer token with a request timeout', async () => {
    let seen;
    globalThis.fetch = async (url, init) => {
      seen = { url, init };
      return new Response('{"ok":true}', { status: 200 });
    };

    assert.deepEqual(await requestJson('https://api.example.test', 'owner/repo', 'secret', 'rules/branches/main'), { ok: true });
    assert.equal(seen.url, 'https://api.example.test/repos/owner/repo/rules/branches/main');
    assert.equal(seen.init.headers.authorization, 'Bearer secret');
    assert.ok(seen.init.signal instanceof AbortSignal);
  });

  it('throws on a non-2xx response and keeps the token out of the message', async () => {
    globalThis.fetch = async () => new Response('rate limited', { status: 403 });

    await assert.rejects(
      requestJson('https://api.example.test', 'owner/repo', 'secret', 'x'),
      (error) => /\(403\): rate limited/.test(error.message) && !error.message.includes('secret'),
    );
  });

  it('throws on a non-JSON success response', async () => {
    globalThis.fetch = async () => new Response('<html>proxy</html>', { status: 200 });

    await assert.rejects(requestJson('https://api.example.test', 'owner/repo', 'secret', 'x'), /non-JSON/);
  });

  it('sends a JSON body and method for a mutation', async () => {
    let seen;
    globalThis.fetch = async (url, init) => {
      seen = init;
      return new Response('{"number":4}', { status: 201 });
    };

    const result = await requestJson('https://api.example.test', 'owner/repo', 'secret', 'issues', {
      method: 'POST',
      body: { title: 'x' },
    });
    assert.deepEqual(result, { number: 4 });
    assert.equal(seen.method, 'POST');
    assert.equal(seen.headers['content-type'], 'application/json');
    assert.equal(seen.body, '{"title":"x"}');
  });

  it('returns null for an empty success body', async () => {
    globalThis.fetch = async () => new Response(null, { status: 204 });

    assert.equal(await requestJson('https://api.example.test', 'owner/repo', 'secret', 'x', { method: 'DELETE' }), null);
  });
});
