import 'server-only';

import type { LiveProvider } from '@/lib/contracts/live';
import { LIVE_PROVIDER_LABEL } from '@/lib/live-providers';
import type { LiveDestinationRow, LiveStore } from '@/lib/live-store';

export interface LiveDisconnectDeps {
  store: LiveStore;
  now: () => Date;
  endDestination: (userId: string, destination: LiveDestinationRow) => Promise<boolean>;
}

async function closeSessionWithoutDestinations(
  deps: LiveDisconnectDeps,
  userId: string,
  sessionId: string,
): Promise<void> {
  const found = await deps.store.getSession(userId, sessionId);
  if (found === null || (found.session.status !== 'created' && found.session.status !== 'live')) return;
  if (found.destinations.some((item) => item.status === 'ready' || item.status === 'pending')) return;
  await deps.store.updateSession(sessionId, userId, { status: 'ended', ended_at: deps.now().toISOString() });
}

export async function endLiveForDisconnectedAccount(
  deps: LiveDisconnectDeps,
  userId: string,
  provider: LiveProvider,
  accountId: string,
): Promise<void> {
  const { store } = deps;
  for (const destination of await store.openDestinationsOfAccount(userId, provider, accountId)) {
    await store.updateSession(destination.session_id, userId, {
      pairing_code_hash: null,
      pairing_expires_at: null,
      pairing_used_at: null,
    });
    const label = LIVE_PROVIDER_LABEL[provider];
    if (destination.status === 'pending') {
      await store.updateDestination(destination.id, userId, {
        status: 'failed',
        encrypted_connection: null,
        error: `The ${label} account was disconnected before its live started.`,
      });
    } else if (!(await deps.endDestination(userId, destination))) {
      await store.updateDestination(destination.id, userId, {
        status: 'failed',
        encrypted_connection: null,
        error: `The ${label} account was disconnected and its live could not be ended here. End it on ${label}.`,
      });
    }
    await closeSessionWithoutDestinations(deps, userId, destination.session_id);
  }
}
