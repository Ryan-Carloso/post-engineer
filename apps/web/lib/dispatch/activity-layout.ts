import 'server-only';

import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { after } from 'next/server';
import { isWakeupDispatch } from '@/lib/dispatch/config';
import { runUserActivity } from '@/lib/dispatch/user-activity';
import { logger } from '@/lib/logger';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { supabaseTimeoutFetch } from '@/lib/supabase/timeout-fetch';

interface CookieValue {
  name: string;
  value: string;
}

function ignoreCookieWrite(): void {
  return undefined;
}

export async function signedInUserId(snapshot: readonly CookieValue[]): Promise<string | null> {
  const values = new Map(snapshot.map((cookie) => [cookie.name, cookie.value]));
  if (values.size === 0) return null;
  const { url, key } = getSupabaseEnv();
  const supabase = createServerClient(url, key, {
    global: { fetch: supabaseTimeoutFetch },
    cookies: {
      get: (name: string) => values.get(name),
      set: ignoreCookieWrite,
      remove: ignoreCookieWrite,
    },
  });
  const { data, error } = await supabase.auth.getClaims();
  const userId: unknown = data?.claims?.sub;
  if (error !== null || typeof userId !== 'string' || userId === '') return null;
  return userId;
}

function logFailure(error: unknown): void {
  logger.warn('[activity] activity hook from the signed-in layout failed', {
    error: error instanceof Error ? error.message : 'unknown error',
  });
}

async function activityFromCookies(snapshot: readonly CookieValue[]): Promise<void> {
  try {
    const userId = await signedInUserId(snapshot);
    if (userId !== null) await runUserActivity(userId);
  } catch (error) {
    logFailure(error);
  }
}

export async function noteSignedInActivity(): Promise<void> {
  if (!isWakeupDispatch()) return;
  const snapshot = (await cookies()).getAll().map(({ name, value }) => ({ name, value }));
  try {
    after(() => activityFromCookies(snapshot));
  } catch (error) {
    logFailure(error);
  }
}
