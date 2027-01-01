import type { NextResponse } from 'next/server';
import { routeErrorResponse } from '@/lib/api-error';
import { JSON_BODY_MAX_BYTES, bodyTooLargeMessage, bodyTooLargeResponse, readBoundedForm, readBoundedJson } from '@/lib/request-body';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isFilled(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

export interface ConnectFieldsFailure {
  ok: false;
  error: string;
  field: string;
  status?: 413;
}

type ConnectFields = { ok: true; fields: Record<string, unknown> } | ConnectFieldsFailure;

export function connectFieldsRefusal(failure: ConnectFieldsFailure, route: string, code?: string): NextResponse {
  if (failure.status === 413) return bodyTooLargeResponse(route, JSON_BODY_MAX_BYTES);
  return routeErrorResponse(400, failure.error, route, { code, field: failure.field });
}

function unreadable(kind: 'too_large' | 'malformed', format: string): ConnectFields {
  if (kind === 'malformed') return { ok: false, error: `Invalid ${format} payload.`, field: 'body' };
  return { ok: false, error: bodyTooLargeMessage(JSON_BODY_MAX_BYTES), field: 'body', status: 413 };
}

export async function parseConnectFields(request: Request, names: readonly string[]): Promise<ConnectFields> {
  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const body = await readBoundedJson(request, JSON_BODY_MAX_BYTES);
    if (body.kind !== 'parsed') return unreadable(body.kind, 'JSON');
    if (!isRecord(body.value)) return unreadable('malformed', 'JSON');
    return { ok: true, fields: body.value };
  }
  const form = await readBoundedForm(request, JSON_BODY_MAX_BYTES);
  if (form.kind !== 'parsed') return unreadable(form.kind, 'multipart');
  const formData = form.value;
  return { ok: true, fields: Object.fromEntries(names.map((name) => [name, formData.get(name)])) };
}
