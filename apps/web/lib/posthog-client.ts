import posthog from 'posthog-js';
import { resolveHost, shouldSendTelemetry } from './posthog-config';

interface AuthSessionSnapshot {
  user?: { id?: string };
}

let initialized = false;
let identifiedUserId: string | undefined;

function userIdFromSession(session: AuthSessionSnapshot | null | undefined): string | undefined {
  if (session === null || session === undefined) return undefined;
  const id = session.user?.id;
  if (typeof id !== 'string' || id.length === 0) return undefined;
  return id;
}

const MASKED_SCRIPT_ERROR_MESSAGE = 'Script error.';
const OPAQUE_SCRIPT_ERROR_EVENT = 'opaque_script_error';

function exceptionListOf(properties: Record<string, unknown>): Record<string, unknown>[] {
  const list = properties['$exception_list'];
  if (!Array.isArray(list)) return [];
  return list.filter(
    (entry): entry is Record<string, unknown> =>
      typeof entry === 'object' && entry !== null,
  );
}

function maskedExceptionMessage(properties: Record<string, unknown>): string | undefined {
  const direct = properties['$exception_message'];
  if (typeof direct === 'string') return direct;
  const first = exceptionListOf(properties)[0];
  const value = first?.['value'];
  return typeof value === 'string' ? value : undefined;
}

function hasStackFrameFilename(properties: Record<string, unknown>): boolean {
  for (const entry of exceptionListOf(properties)) {
    const stacktrace = entry['stacktrace'];
    if (typeof stacktrace !== 'object' || stacktrace === null) continue;
    const frames = (stacktrace as Record<string, unknown>)['frames'];
    if (!Array.isArray(frames)) continue;
    for (const frame of frames) {
      if (typeof frame !== 'object' || frame === null) continue;
      const filename = (frame as Record<string, unknown>)['filename'];
      if (typeof filename === 'string' && filename.length > 0) return true;
    }
  }
  return false;
}

export function annotateOpaqueScriptError<
  T extends { event: string; properties: Record<string, unknown> },
>(event: T): T {
  if (event.event !== '$exception') return event;
  if (maskedExceptionMessage(event.properties) !== MASKED_SCRIPT_ERROR_MESSAGE) return event;
  if (hasStackFrameFilename(event.properties)) return event;
  for (const key of Object.keys(event.properties)) {
    if (key.startsWith('$exception_') || key.startsWith('$sentry_')) {
      delete event.properties[key];
    }
  }
  event.properties['opaque_script_error'] = true;
  event.event = OPAQUE_SCRIPT_ERROR_EVENT;
  return event;
}

function warnIdentityWatch(error: unknown): void {
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
  console.warn(`[posthog] failed to bind the authenticated user (${detail})`);
}

function identifyAuthenticatedUser(userId: string): void {
  if (identifiedUserId === userId) return;
  try {
    posthog.identify(userId);
  } catch (error: unknown) {
    warnIdentityWatch(error);
    return;
  }
  identifiedUserId = userId;
}

function forgetAuthenticatedUser(): void {
  if (identifiedUserId === undefined) return;
  if (!shouldSendTelemetry()) return;
  try {
    posthog.reset();
  } catch (error: unknown) {
    warnIdentityWatch(error);
    return;
  }
  identifiedUserId = undefined;
}

async function watchAuthenticatedSession(): Promise<void> {
  const { createSupabaseClient } = await import('./supabase/client');
  const supabase = createSupabaseClient();
  const { data } = await supabase.auth.getSession();
  const currentId = userIdFromSession(data.session);
  if (currentId !== undefined) identifyAuthenticatedUser(currentId);
  supabase.auth.onAuthStateChange((_event, session) => {
    const nextId = userIdFromSession(session);
    if (nextId === undefined) {
      forgetAuthenticatedUser();
      return;
    }
    identifyAuthenticatedUser(nextId);
  });
}

export function initClientPosthog(): void {
  if (initialized) return;
  if (!shouldSendTelemetry()) return;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) {
    console.warn('[posthog] NEXT_PUBLIC_POSTHOG_KEY not set — PostHog telemetry disabled');
    return;
  }
  initialized = true;
  posthog.init(key, {
    api_host: resolveHost(process.env.NEXT_PUBLIC_POSTHOG_HOST, (message) => console.warn(message)),
    capture_exceptions: true,
    before_send: (event) => annotateOpaqueScriptError(event),
  });
  void watchAuthenticatedSession().catch(warnIdentityWatch);
}
