import 'server-only';

import type { WhopEventData } from './whop-core';
import type { WhopStore } from './whop-store';

interface MembershipOrigin {
  ownerId: string;
  personaId: string;
  postId: string;
  credited: boolean;
}

export async function attributionFor(store: WhopStore, event: WhopEventData) {
  if (event.checkoutConfigurationId !== null) {
    const link = await store.linkForCheckout(event.checkoutConfigurationId);
    if (link !== null && link.business_id === event.businessId) {
      const connection = await store.connectionForPersona(link.persona_id);
      const credited = connection !== null && connection.business_id === event.businessId;
      return { ownerId: link.owner_id, personaId: link.persona_id, postId: link.post_id, credited };
    }
    return null;
  }
  if (event.membershipId !== null && event.businessId !== null) {
    const origin = await store.ledgerForMembership(event.membershipId);
    if (origin !== null && origin.business_id === event.businessId && origin.owner_id !== null && origin.persona_id !== null && origin.post_id !== null) {
      const { owner_id: ownerId, persona_id: personaId, post_id: postId, credited } = origin;
      return attributionForMembership(store, { ownerId, personaId, postId, credited }, event.businessId);
    }
  }
  return null;
}

async function attributionForMembership(store: WhopStore, origin: MembershipOrigin, businessId: string) {
  const connection = await store.connectionForPersona(origin.personaId);
  if (connection !== null && connection.business_id === businessId) {
    return { ownerId: origin.ownerId, personaId: origin.personaId, postId: origin.postId, credited: origin.credited };
  }
  const holder = await store.connectionForBusiness(businessId);
  if (holder !== null && holder.persona_id !== origin.personaId) {
    return { ownerId: null, personaId: null, postId: null, credited: false };
  }
  return { ownerId: origin.ownerId, personaId: origin.personaId, postId: origin.postId, credited: false };
}
