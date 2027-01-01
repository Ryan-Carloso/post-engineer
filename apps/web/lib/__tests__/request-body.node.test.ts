import { describe, expect, it } from 'vitest';
import { NextResponse } from 'next/server';
import { readBoundedForm, readRequestForm, readRequestJson } from '@/lib/request-body';

const URL_ = 'https://app.example/api/x';
const refuse = () => NextResponse.json({ error: 'malformed' }, { status: 400 });

function post(body: BodyInit, contentType?: string): Request {
  return new Request(URL_, { method: 'POST', body, ...(contentType === undefined ? {} : { headers: { 'content-type': contentType } }) });
}

describe('readRequestJson', () => {
  it('returns the value of a body that fits exactly', async () => {
    const text = JSON.stringify({ name: 'Ana ção' });
    const maxBytes = new TextEncoder().encode(text).byteLength;
    expect(await readRequestJson(post(text), 'POST /api/x', { maxBytes })).toEqual({ ok: true, value: { name: 'Ana ção' } });
  });

  it('answers 413 with the limit for one byte more', async () => {
    const read = await readRequestJson(post('"1234"'), 'POST /api/x', { maxBytes: 5, malformed: refuse });
    if (read.ok) throw new Error('expected a refusal');
    expect(read.response.status).toBe(413);
    expect(await read.response.json()).toMatchObject({ error: 'Request body must be at most 5 bytes.', code: 'VALIDATION_FAILED', field: 'body' });
  });

  it('uses the answer of the route for a malformed body, and null without one', async () => {
    const refused = await readRequestJson(post('{'), 'POST /api/x', { malformed: refuse });
    expect(refused.ok ? null : refused.response.status).toBe(400);
    expect(await readRequestJson(post('{'), 'POST /api/x')).toEqual({ ok: true, value: null });
  });
});

describe('readRequestForm', () => {
  it('keeps the text and the files of a multipart form', async () => {
    const form = new FormData();
    form.append('name', 'Ana');
    form.append('photo', new File([new Uint8Array([0, 255, 10])], 'a.png', { type: 'image/png' }));
    const read = await readRequestForm(post(form), 'POST /api/x', { maxBytes: 4096, malformed: refuse });
    if (!read.ok) throw new Error('expected a form');
    expect(read.value.get('name')).toBe('Ana');
    const photo = read.value.get('photo') as File;
    expect([...new Uint8Array(await photo.arrayBuffer())]).toEqual([0, 255, 10]);
  });

  it('reads a urlencoded form', async () => {
    const read = await readBoundedForm(post(new URLSearchParams({ code: 'a+b' })), 4096);
    expect(read.kind === 'parsed' ? read.value.get('code') : null).toBe('a+b');
  });

  it('answers 413 above the limit and 400 for a body that is not a form', async () => {
    const big = await readRequestForm(post('a=1234', 'application/x-www-form-urlencoded'), 'POST /api/x', { maxBytes: 3, malformed: refuse });
    expect(big.ok ? null : big.response.status).toBe(413);
    const text = await readRequestForm(post('hello', 'text/plain'), 'POST /api/x', { maxBytes: 4096, malformed: refuse });
    expect(text.ok ? null : text.response.status).toBe(400);
    expect(await readBoundedForm(new Request(URL_, { method: 'POST', body: new Uint8Array([1]) }), 10)).toEqual({ kind: 'malformed' });
  });
});
