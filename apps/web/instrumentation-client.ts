import posthog from "posthog-js";
import { resolveHost } from "./lib/posthog-config";

const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;

interface AuthSessionSnapshot {
  user?: { id?: string };
}

let identifiedUserId: string | undefined;

function userIdFromSession(session: AuthSessionSnapshot | null | undefined): string | undefined {
  if (session === null || session === undefined) return undefined;
  const id = session.user?.id;
  if (typeof id !== "string" || id.length === 0) return undefined;
  return id;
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
  try {
    posthog.reset();
  } catch (error: unknown) {
    warnIdentityWatch(error);
    return;
  }
  identifiedUserId = undefined;
}

function warnIdentityWatch(error: unknown): void {
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : "unknown error";
  console.warn(`[posthog] failed to bind the authenticated user (${detail})`);
}

async function watchAuthenticatedSession(): Promise<void> {
  const { createSupabaseClient } = await import("./lib/supabase/client");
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

if (!key) {
  console.warn(
    "[posthog] NEXT_PUBLIC_POSTHOG_KEY not set — PostHog telemetry disabled",
  );
} else {
  posthog.init(key, {
    api_host: resolveHost(process.env.NEXT_PUBLIC_POSTHOG_HOST, (message) =>
      console.warn(message),
    ),
    capture_exceptions: true,
  });
  void watchAuthenticatedSession().catch(warnIdentityWatch);
}

export default posthog;
