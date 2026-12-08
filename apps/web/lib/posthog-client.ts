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
  });
  void watchAuthenticatedSession().catch(warnIdentityWatch);
}
