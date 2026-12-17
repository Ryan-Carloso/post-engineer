import { NotFoundView } from '@/components/not-found-view';
import { authErrorLogFields, isTransientAuthError } from '@/lib/auth-error';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export default async function MainNotFound() {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error !== null && error.name !== 'AuthSessionMissingError') {
    const log = isTransientAuthError(error) ? console.warn : console.error;
    log('[not-found] getClaims failed, rendering signed out', authErrorLogFields(error));
  }
  const subject: unknown = data?.claims.sub;
  const signedIn = error === null && typeof subject === 'string' && subject.length > 0;

  return <NotFoundView signedIn={signedIn} />;
}
