export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function sanitizeEngineError(error: string): string {
  return error
    .replace(/\bBearer\s+[^\s]+/gi, 'Bearer [redacted]')
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/([?&](?:api[_-]?key|access[_-]?token|token)=)[^\s&]+/gi, '$1[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{20,}/g, '[redacted]');
}

export class ApiError extends Error {
  readonly code: string | null;
  readonly field: string | null;
  readonly status: number | null;
  readonly delivered: boolean;
  readonly postUrl: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(
    message: string,
    code: string | null,
    field: string | null,
    status: number | null = null,
    delivered: boolean = false,
    postUrl: string | null = null,
    retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.field = field;
    this.status = status;
    this.delivered = delivered;
    this.postUrl = postUrl;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

import { MAX_PERSONA_PHOTO_MB, MAX_UPLOAD_VIDEO_MB } from './limits.js';

export class ImageTooLargeError extends Error {
  readonly path: string;
  readonly sizeBytes: number;

  constructor(path: string, sizeBytes: number) {
    super(`Image "${path}" is too large (${sizeBytes} bytes; max ${MAX_PERSONA_PHOTO_MB}MB).`);
    this.name = 'ImageTooLargeError';
    this.path = path;
    this.sizeBytes = sizeBytes;
  }
}

export class VideoTooLargeError extends Error {
  readonly path: string;
  readonly sizeBytes: number;

  constructor(path: string, sizeBytes: number) {
    super(`Video "${path}" is too large (${sizeBytes} bytes; max ${MAX_UPLOAD_VIDEO_MB} MB).`);
    this.name = 'VideoTooLargeError';
    this.path = path;
    this.sizeBytes = sizeBytes;
  }
}

const MAX_ERROR_BODY_CHARS = 200;

function truncateDetail(text: string): string {
  if (text.length <= MAX_ERROR_BODY_CHARS) return text;
  return `${text.slice(0, MAX_ERROR_BODY_CHARS)}…(+${text.length - MAX_ERROR_BODY_CHARS} chars)`;
}

const BETA_ACCESS_REQUIRED_CODE = 'BETA_ACCESS_REQUIRED';

const ACCESS_BLOCKED_MESSAGES: Record<string, { base: string; callToAction: string }> = {
  BETA_ACCESS_REQUIRED: {
    base: 'This account has no active access window: scheduling and publishing are blocked, reading your data still works.',
    callToAction: 'Request access in the Post Engineer WhatsApp group',
  },
};

function accessBlockedMessage(code: string, contactUrl: unknown): string {
  const { base, callToAction } = ACCESS_BLOCKED_MESSAGES[code];
  if (typeof contactUrl !== 'string' || !contactUrl.startsWith('https://')) return `${base} ${callToAction}.`;
  return `${base} ${callToAction}: ${contactUrl.slice(0, 200)}`;
}

function listedErrorMessages(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown): string[] => {
    if (typeof item !== 'object' || item === null || !('message' in item)) return [];
    return typeof item.message === 'string' ? [item.message] : [];
  });
}

function listedErrorDetail(errors: unknown, hasTopLevelError: boolean): string | null {
  const listed = listedErrorMessages(errors);
  if (listed.length > 1 || (listed.length === 1 && !hasTopLevelError)) return listed.join(' ');
  return null;
}

export function readApiFailure(errorText: string): {
  detail: string;
  code: string | null;
  field: string | null;
  delivered: boolean;
  postUrl: string | null;
} {
  let code: string | null = null;
  let field: string | null = null;
  let delivered = false;
  let postUrl: string | null = null;
  let detail = truncateDetail(errorText);
  try {
    const parsed: unknown = JSON.parse(errorText);
    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as Record<string, unknown>;
      const topLevelError: unknown = record.error;
      let hasTopLevelError = false;
      if (typeof topLevelError === 'string' && topLevelError.length > 0) {
        detail = truncateDetail(topLevelError);
        hasTopLevelError = true;
      }
      const listedText = listedErrorDetail(record.errors, hasTopLevelError);
      if (listedText !== null) {
        detail = truncateDetail(listedText);
      }
      if (typeof record.code === 'string') code = record.code;
      if (typeof record.field === 'string') field = record.field;
      if (record.delivered === true) delivered = true;
      if (typeof record.postUrl === 'string') postUrl = record.postUrl;
      if (code === BETA_ACCESS_REQUIRED_CODE) {
        detail = accessBlockedMessage(code, record.contactUrl);
      }
    }
  } catch {
  }
  return { detail, code, field, delivered, postUrl };
}

export function parseRetryAfterSeconds(header: string | null): number | null {
  if (header === null || !/^\d+$/.test(header.trim())) return null;
  return Number(header.trim());
}

export function apiErrorBody(
  error: ApiError,
  tool: string,
  action: string,
): Record<string, unknown> {
  return {
    tool,
    action,
    code: error.code,
    field: error.field,
    status: error.status,
    retryAfterSeconds: error.retryAfterSeconds,
    delivered: error.delivered,
    ...(error.postUrl !== null ? { postUrl: error.postUrl } : {}),
    message: sanitizeEngineError(error.message),
  };
}

export async function apiErrorFromResponse(response: Response, action: string): Promise<ApiError> {
  const failure = readApiFailure(await response.text());
  const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get('retry-after'));
  const codePart = failure.code !== null ? ` [code=${failure.code}]` : '';
  const fieldPart = failure.field !== null ? ` field=${failure.field}` : '';
  const retryPart = retryAfterSeconds !== null ? ` retry after ${retryAfterSeconds}s` : '';
  return new ApiError(
    sanitizeEngineError(
      `Failed to ${action}: ${response.status}${codePart}${fieldPart}${retryPart} ${failure.detail}`,
    ),
    failure.code, failure.field, response.status, failure.delivered, failure.postUrl,
    retryAfterSeconds,
  );
}
