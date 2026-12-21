import 'server-only';

import { logSessionError } from '@/lib/auth-error';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function serverSignedIn(scope: string): Promise<boolean> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getClaims();
    if (error !== null && error.name !== 'AuthSessionMissingError') logSessionError(scope, error);
    const subject: unknown = data?.claims.sub;
    return error === null && typeof subject === 'string' && subject.length > 0;
  } catch (error: unknown) {
    logSessionError(scope, error);
    return false;
  }
}
