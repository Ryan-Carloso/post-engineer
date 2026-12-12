import { isValidKey } from './keys';

export interface ScheduleCommand {
  key: string;
  at: number;
  version: number;
}

export interface CancelCommand {
  key: string;
  version: number;
}

const MAX_BODY_LENGTH = 1024;

export const INTERNAL_SCHEDULE_URL = 'https://wakeup.internal/schedule';
export const INTERNAL_CANCEL_URL = 'https://wakeup.internal/cancel';

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  if (text.length > MAX_BODY_LENGTH) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

export function parseScheduleBody(text: string): { at: number; version: number } | null {
  const body = parseJsonObject(text);
  if (body === null) return null;
  const { at, version } = body;
  if (!isNonNegativeInteger(at) || !isNonNegativeInteger(version)) return null;
  return { at, version };
}

export function parseVersionParam(raw: string | null): number | null {
  if (raw === null || !/^\d{1,16}$/.test(raw)) return null;
  const version = Number(raw);
  return Number.isSafeInteger(version) ? version : null;
}

export function parseScheduleCommand(text: string): ScheduleCommand | null {
  const body = parseJsonObject(text);
  if (body === null || typeof body.key !== 'string' || !isValidKey(body.key)) return null;
  const timing = parseScheduleBody(text);
  if (timing === null) return null;
  return { key: body.key, ...timing };
}

export function parseCancelCommand(text: string): CancelCommand | null {
  const body = parseJsonObject(text);
  if (body === null || typeof body.key !== 'string' || !isValidKey(body.key)) return null;
  if (!isNonNegativeInteger(body.version)) return null;
  return { key: body.key, version: body.version };
}

export function jsonResponse(status: number, payload: Record<string, unknown>): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}
