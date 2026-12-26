import type { QueryClient } from '@tanstack/react-query';
import posthog from 'posthog-js';
import { z } from 'zod';
import type { DeleteAccountBody } from '@/lib/account-deletion/contract';
import { shouldSendTelemetry } from '@/lib/posthog-config';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { createSupabaseClient } from '@/lib/supabase/client';

export type DeletionOutcome =
  | { kind: 'deleted' }
  | { kind: 'signIn' }
  | { kind: 'publishing' }
  | { kind: 'networks'; networks: string[] }
  | { kind: 'refused' }
  | { kind: 'incomplete' };

const RefusalSchema = z.object({ code: z.string(), networks: z.array(z.string()).optional() });

async function readRefusal(response: Response): Promise<DeletionOutcome> {
  const refusal = RefusalSchema.safeParse(await response.json().catch(() => null));
  if (!refusal.success) return { kind: 'refused' };
  const { code, networks } = refusal.data;
  if (code === 'RECENT_SIGN_IN_REQUIRED') return { kind: 'signIn' };
  if (code === 'ACCOUNT_DELETE_PUBLISHING') return { kind: 'publishing' };
  if (code === 'ACCOUNT_DELETE_SCHEDULED_ON_NETWORKS' && networks !== undefined) return { kind: 'networks', networks };
  return { kind: 'refused' };
}

export async function requestAccountDeletion(body: DeleteAccountBody): Promise<DeletionOutcome> {
  try {
    for (;;) {
      const response = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (response.status === 200) return { kind: 'deleted' };
      if (response.status === 202) continue;
      if (response.status >= 500) return { kind: 'incomplete' };
      notifyIfSessionExpired(response);
      return await readRefusal(response);
    }
  } catch {
    return { kind: 'incomplete' };
  }
}

export async function leaveSession(queryClient: QueryClient, destination: string): Promise<void> {
  try {
    queryClient.clear();
    await createSupabaseClient().auth.signOut({ scope: 'local' });
    if (shouldSendTelemetry()) posthog.reset();
  } catch (error) {
    console.warn('[account-delete] the browser session could not be cleared', error);
  } finally {
    window.location.assign(destination);
  }
}
