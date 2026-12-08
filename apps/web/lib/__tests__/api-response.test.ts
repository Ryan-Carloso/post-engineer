import { describe, expect, it } from 'vitest';
import { throwForBadResponse } from '../api-response';
import { HttpStatusError } from '../errors';

function jsonResponse(body: unknown, status = 409): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function thrown(response: Response, fallback = 'fallback'): Promise<HttpStatusError> {
  try {
    await throwForBadResponse(response, fallback);
  } catch (error) {
    expect(error).toBeInstanceOf(HttpStatusError);
    return error as HttpStatusError;
  }
  throw new Error('throwForBadResponse did not throw');
}

describe('throwForBadResponse', () => {
  it('sets code from a string code on the JSON body', async () => {
    const error = await thrown(jsonResponse({ error: 'gone', code: 'VIDEO_UPLOAD_CONSUMED' }, 409));

    expect(error.message).toBe('gone');
    expect(error.status).toBe(409);
    expect(error.code).toBe('VIDEO_UPLOAD_CONSUMED');
  });

  it('leaves code undefined when the JSON body has no code', async () => {
    const error = await thrown(jsonResponse({ error: 'nope' }, 500));

    expect(error.message).toBe('nope');
    expect(error.status).toBe(500);
    expect(error.code).toBeUndefined();
  });

  it('leaves code undefined when code is not a string', async () => {
    const error = await thrown(jsonResponse({ error: 'nope', code: 409 }, 409));

    expect(error.code).toBeUndefined();
    expect(error.message).toBe('nope');
  });

  it('leaves code undefined and uses the fallback when the body is not JSON', async () => {
    const error = await thrown(new Response('not json', { status: 502 }), 'fallback');

    expect(error.message).toBe('fallback');
    expect(error.status).toBe(502);
    expect(error.code).toBeUndefined();
  });

  it('keeps code undefined for callers that only pass message and status', () => {
    expect(new HttpStatusError('Session expired', 401).code).toBeUndefined();
  });
});
