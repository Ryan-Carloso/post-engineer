import 'server-only';

import type { LiveSessionView } from '@/lib/contracts/live';
import type { LiveSessionWithDestinations } from '@/lib/live-store';

export function sessionView(found: LiveSessionWithDestinations): LiveSessionView {
  const session = found.session;
  const destinations = found.destinations.map((destination) => {
    const provider = destination.provider;
    const accountId = destination.provider_account_id;
    const status = destination.status;
    const permalink = destination.permalink;
    const error = destination.error;
    return { provider, accountId, status, permalink, error };
  });
  const id = session.id;
  const title = session.title;
  const description = session.description;
  const personaId = session.persona_id;
  const status = session.status;
  const createdAt = session.created_at;
  const startedAt = session.started_at;
  const endedAt = session.ended_at;
  return { id, title, description, personaId, status, createdAt, startedAt, endedAt, destinations };
}
