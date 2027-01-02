import { getPostHogServer } from './posthog-server';
import { scrubSecrets, redactCredentialFragments } from './scrub';
import { scrubErrorText, scrubTextLeaves } from './scrub-error-text';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function safeJson(value: unknown): string {
  try {
    const text = JSON.stringify(value) ?? '[unserializable]';
    return text.length > 500 ? `${text.slice(0, 500)}...` : text;
  } catch {
    return '[unserializable]';
  }
}

export function toError(cause: unknown, fallbackMessage?: string): Error {
  if (cause instanceof Error) return cause;
  if (isRecord(cause) && typeof cause.message === 'string' && cause.message.length > 0) {
    return new Error(cause.message);
  }
  if (cause === undefined || cause === null) {
    return new Error(fallbackMessage !== undefined && fallbackMessage.length > 0 ? fallbackMessage : 'Unknown error');
  }
  return new Error(`Non-error value reported: ${safeJson(cause)}`);
}

const MAX_REPORT_BODY_CHARS = 200;
const MAX_STACKTRACE_CHARS = 4000;

function isRoutePath(value: string): boolean {
  return value.startsWith('/api/') && !/\s/.test(value);
}

function sanitizeReportBody(value: unknown): unknown {
  if (typeof value === 'string') {
    if (isRoutePath(value)) return redactCredentialFragments(value).slice(0, MAX_REPORT_BODY_CHARS);
    return scrubErrorText(value, MAX_REPORT_BODY_CHARS);
  }
  if (value !== null && typeof value === 'object') {
    try {
      const scrubbed = scrubSecrets(value as Record<string, unknown>);
      const json = JSON.stringify(scrubbed) ?? '[unserializable]';
      return scrubErrorText(json, MAX_REPORT_BODY_CHARS);
    } catch {
      return '[unserializable]';
    }
  }
  return value;
}

function nestedCauseOf(error: Error): unknown {
  const nested = (error as { cause?: unknown }).cause;
  if (nested === undefined || nested === null) return undefined;
  if (nested instanceof Error) return nested.message;
  return nested;
}

interface ReportMetadata {
  own: Record<string, unknown>;
  nested: Record<string, unknown>;
}

function cleanMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
  const safe = scrubSecrets(metadata);
  for (const [key, value] of Object.entries(safe)) {
    if (typeof value === 'string') safe[key] = sanitizeReportBody(value);
  }
  return safe;
}

function reportMetadata(metadata: Record<string, unknown> | undefined): ReportMetadata {
  if (metadata === undefined) return { own: {}, nested: {} };
  const { metadata: inner, ...own } = metadata;
  if (!isRecord(inner) || Array.isArray(inner)) return { own: cleanMetadata(metadata), nested: {} };
  return { own: cleanMetadata(own), nested: cleanMetadata(inner) };
}

function reportErrorToPostHog(message: string, cause: unknown, metadata?: Record<string, unknown>, logId?: string): void {
  try {
    const client = getPostHogServer();
    if (!client) return;
    const error = toError(cause, message);
    const { own, nested } = reportMetadata(metadata);
    const properties: Record<string, unknown> = {
      ...nested,
      $exception_message: scrubErrorText(error.message),
      $exception_type: error.name,
      $exception_stacktrace: error.stack ? scrubErrorText(error.stack, MAX_STACKTRACE_CHARS) : error.stack,
      log_message: message,
      logId,
      ...own,
    };
    if (!(cause instanceof Error) && cause !== undefined) properties['cause'] = sanitizeReportBody(scrubTextLeaves(cause, MAX_REPORT_BODY_CHARS));
    if (cause instanceof Error) {
      const innerCause = nestedCauseOf(cause);
      if (innerCause !== undefined) properties['cause'] = sanitizeReportBody(scrubTextLeaves(innerCause, MAX_REPORT_BODY_CHARS));
    }
    error.message = String(properties['$exception_message']);
    if (typeof properties['$exception_stacktrace'] === 'string') {
      error.stack = properties['$exception_stacktrace'];
    }
    client.captureException(error, properties);
  } catch {
  }
}

function reportWarningToPostHog(message: string, metadata?: Record<string, unknown>, logId?: string): void {
  try {
    const client = getPostHogServer();
    if (!client) return;
    const { own, nested } = reportMetadata(metadata);
    client.capture('server_warning', {
      ...nested,
      message: redactCredentialFragments(message),
      logId,
      ...own,
    });
  } catch {
  }
}

const MAX_CONSOLE_DEPTH = 5;

function describeErrorField(key: string, item: unknown, depth: number): unknown {
  if (item instanceof Error) return safeError(item, depth + 1);
  if (typeof item === 'string') return scrubSecrets({ [key]: item })[key];
  if (typeof item === 'number' || typeof item === 'boolean') return item;
  return undefined;
}

function safeError(error: Error, depth: number): Error {
  const message = redactCredentialFragments(error.message);
  const stack = error.stack === undefined ? undefined : redactCredentialFragments(error.stack);
  const fields = Object.entries(error);
  const nested = (error as { cause?: unknown }).cause;
  if (message === error.message && stack === error.stack && fields.length === 0 && nested === undefined) return error;
  const copy = new Error(message);
  Object.defineProperty(copy, 'name', { value: error.name, configurable: true, writable: true });
  copy.stack = stack;
  if (depth >= MAX_CONSOLE_DEPTH) return copy;
  for (const [key, item] of fields) {
    if (key === 'name' || key === 'message' || key === 'stack' || key === 'cause') continue;
    const described = describeErrorField(key, item, depth);
    if (described !== undefined) Object.assign(copy, { [key]: described });
  }
  if (nested instanceof Error) copy.cause = safeError(nested, depth + 1);
  else if (isRecord(nested)) copy.cause = scrubSecrets(nested);
  else if (nested !== undefined) copy.cause = safeForConsole(nested, depth + 1);
  return copy;
}

function safeForConsole(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return redactCredentialFragments(value);
  if (value instanceof Error) return safeError(value, depth);
  if (depth >= MAX_CONSOLE_DEPTH || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => safeForConsole(item, depth + 1));
  if (value instanceof Date) return value;
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) copy[key] = safeForConsole(item, depth + 1);
  return copy;
}

function writeConsole(
  level: 'INFO' | 'WARN' | 'ERROR' | 'DEBUG',
  message: string,
  metadata?: Record<string, unknown>,
  error?: Error,
): string {
  const timestamp = new Date().toISOString();
  const logId = `${timestamp.slice(0, 10)}_${timestamp.slice(11, 19).replace(/:/g, '')}_${crypto.randomUUID().replace(/-/g, '').substring(0, 6)}`;

  const metaWithId = safeForConsole({ logId, ...(metadata ?? {}) });
  const args: unknown[] = [redactCredentialFragments(message), metaWithId];
  if (error !== undefined) args.push(safeForConsole(error));

  if (level === 'ERROR') {
    console.error(...args);
  } else if (level === 'WARN') {
    console.warn(...args);
  } else {
    console.log(...args);
  }

  return logId;
}

class Logger {

  public generateLogId(): string {
    const now = new Date();
    const date = now.toISOString().split('T')[0];
    const time = now.toTimeString().split(' ')[0].replace(/:/g, '');
    const random = crypto.randomUUID().replace(/-/g, '').substring(0, 6);
    return `${date}_${time}_${random}`;
  }

  info(message: string, metadata?: Record<string, unknown>): string {
    return writeConsole('INFO', message, metadata);
  }

  debug(message: string, metadata?: Record<string, unknown>): string {
    return writeConsole('DEBUG', message, metadata);
  }

  warn(message: string, metadata?: Record<string, unknown>): string {
    const logId = writeConsole('WARN', message, metadata);
    reportWarningToPostHog(message, metadata, logId);
    return logId;
  }

  error(message: string, cause?: unknown, metadata?: Record<string, unknown>): string {
    const logId = writeConsole('ERROR', message, metadata, cause === undefined ? undefined : toError(cause, message));
    reportErrorToPostHog(message, cause, metadata, logId);
    return logId;
  }

  logUploadSuccess(logId: string, result: { videoId: string; videoUrl: string; duration: number }): void {
    console.log('[INFO] [UPLOAD_SUCCESS]', messageWithLogId(logId, 'Upload completed successfully'), result);
  }

  logUploadError(logId: string, error: Error, metadata: Record<string, unknown>): void {
    console.error('[ERROR] [UPLOAD_ERROR]', messageWithLogId(logId, 'Upload error'), safeForConsole(metadata), safeForConsole(error));
    reportErrorToPostHog('Upload error', error, { logId, ...metadata });
  }

  logOAuthError(logId: string, error: Error): void {
    console.error('[ERROR] [OAUTH_ERROR]', messageWithLogId(logId, 'OAuth flow error'), safeForConsole(error));
    reportErrorToPostHog('OAuth flow error', error, { logId });
  }

}

function messageWithLogId(logId: string, message: string): string {
  return `[${logId}] ${message}`;
}

export const logger = new Logger();
