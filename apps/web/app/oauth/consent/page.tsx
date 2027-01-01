import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getOAuthKeys } from '@/lib/oauth/keys';
import { verifyConsentRequest } from '@/lib/oauth/tokens';
import { logger } from '@/lib/logger';
import { clientStillExists, resolveClient } from '@/lib/oauth/resolve-client';
import { sanitizeClientName } from '@/lib/oauth/client-name';
import { redirectDestination } from '@/lib/oauth/redirect-uri';
import { OAuthConsentCard } from './consent-card';

export default async function OAuthConsentPage({
  searchParams,
}: {
  searchParams: Promise<{ request?: string }>;
}) {
  const { request: token } = await searchParams;
  const resume = `/oauth/consent?request=${encodeURIComponent(token ?? '')}`;

  let keys: Awaited<ReturnType<typeof getOAuthKeys>>;
  try {
    keys = await getOAuthKeys();
  } catch (error) {
    logger.error('[oauth/consent] OAuth signing keys unavailable', error);
    throw new Error('OAuth signing keys unavailable', { cause: error });
  }
  const claims = token ? await verifyConsentRequest(keys, token).catch(() => null) : null;
  const destination = claims ? redirectDestination(claims.redirectUri) : null;
  if (!claims || !token || !destination) {
    redirect('/landing');
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || user.id !== claims.sub) {
    redirect(`/login?next=${encodeURIComponent(resume)}`);
  }

  const service = createSupabaseServiceClient();
  const client = await resolveClient(claims.clientId, service);
  if (client === null && !(await clientStillExists(claims.clientId, service))) redirect('/landing');
  const scopes = claims.scope.split(' ').filter((scope) => scope.length > 0);
  const displayName = sanitizeClientName(client?.clientName, 'o aplicativo');

  return (
    <OAuthConsentCard
      token={token}
      displayName={displayName}
      email={user.email}
      scopes={scopes}
      destination={destination}
    />
  );
}
