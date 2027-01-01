import type { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { readBoundedBytes, readBoundedText } from '@/lib/oauth/dcr-limits';

export const JSON_BODY_MAX_BYTES = 64 * 1024;
export const POST_BODY_MAX_BYTES = 512 * 1024;

export type ParsedBody<T> = { kind: 'parsed'; value: T } | { kind: 'too_large' } | { kind: 'malformed' };

export type RequestBody<T> = { ok: true; value: T } | { ok: false; response: NextResponse };

export async function readBoundedJson(request: Request, maxBytes: number): Promise<ParsedBody<unknown>> {
  const read = await readBoundedText(request, maxBytes);
  if (!read.ok) return { kind: 'too_large' };
  try {
    return { kind: 'parsed', value: JSON.parse(read.text) as unknown };
  } catch {
    return { kind: 'malformed' };
  }
}

export async function readBoundedForm(request: Request, maxBytes: number): Promise<ParsedBody<FormData>> {
  const read = await readBoundedBytes(request, maxBytes);
  if (!read.ok) return { kind: 'too_large' };
  const contentType = request.headers.get('content-type');
  if (contentType === null) return { kind: 'malformed' };
  try {
    const form = await new Response(read.bytes, { headers: { 'content-type': contentType } }).formData();
    return { kind: 'parsed', value: form };
  } catch {
    return { kind: 'malformed' };
  }
}

export function bodyTooLargeMessage(maxBytes: number): string {
  return `Request body must be at most ${maxBytes} bytes.`;
}

export function bodyTooLargeResponse(route: string, maxBytes: number): NextResponse {
  return apiErrorResponse(413, bodyTooLargeMessage(maxBytes), { route, code: 'VALIDATION_FAILED', field: 'body' });
}

export async function readRequestJson(
  request: Request,
  route: string,
  options: { maxBytes?: number; malformed?: () => NextResponse } = {},
): Promise<RequestBody<unknown>> {
  const maxBytes = options.maxBytes ?? JSON_BODY_MAX_BYTES;
  const body = await readBoundedJson(request, maxBytes);
  if (body.kind === 'parsed') return { ok: true, value: body.value };
  if (body.kind === 'too_large') return { ok: false, response: bodyTooLargeResponse(route, maxBytes) };
  return options.malformed === undefined ? { ok: true, value: null } : { ok: false, response: options.malformed() };
}

export async function readRequestForm(
  request: Request,
  route: string,
  options: { maxBytes: number; malformed: () => NextResponse },
): Promise<RequestBody<FormData>> {
  const body = await readBoundedForm(request, options.maxBytes);
  if (body.kind === 'parsed') return { ok: true, value: body.value };
  return { ok: false, response: body.kind === 'too_large' ? bodyTooLargeResponse(route, options.maxBytes) : options.malformed() };
}
