import type { ScheduledSlot } from '@/lib/api';
import type { PersonaPhoto } from './calendar-days';
import type { PostJoins } from './post-joins';

const RING_CLASSES = ['ring-chart-1', 'ring-chart-2', 'ring-chart-3', 'ring-chart-4', 'ring-chart-5'] as const;
const NO_PERSONA_RING = 'ring-line';

export interface SlotPersona extends PersonaPhoto {
  key: string;
  ring: string;
}

export interface PersonaLabels {
  none: string;
  removed: string;
}

export function personaRing(personaIds: readonly string[], personaId: string | null): string {
  const index = personaId === null ? -1 : personaIds.indexOf(personaId);
  return index < 0 ? NO_PERSONA_RING : RING_CLASSES[index % RING_CLASSES.length];
}

export function slotPersona(slot: ScheduledSlot, joins: PostJoins, labels: PersonaLabels): SlotPersona {
  const personaId = joins.scheduleById.get(slot.scheduleId)?.personaId ?? null;
  if (personaId === null) return { key: 'none', name: labels.none, ring: NO_PERSONA_RING };
  const ring = personaRing([...joins.personaPhotoById.keys()], personaId);
  const photo = joins.personaPhotoById.get(personaId);
  if (photo === undefined) return { key: 'removed', name: labels.removed, ring };
  return { ...photo, key: personaId, ring };
}

export interface PersonaCount {
  persona: SlotPersona;
  count: number;
}

export function countByPersona(slots: readonly ScheduledSlot[], joins: PostJoins, labels: PersonaLabels): PersonaCount[] {
  const counts = new Map<string, PersonaCount>();
  for (const slot of slots) {
    const persona = slotPersona(slot, joins, labels);
    const current = counts.get(persona.key);
    if (current === undefined) counts.set(persona.key, { persona, count: 1 });
    else current.count += 1;
  }
  const order = [...joins.personaPhotoById.keys()];
  const rank = (entry: PersonaCount): number => {
    const index = order.indexOf(entry.persona.key);
    return index < 0 ? order.length : index;
  };
  return [...counts.values()].sort((a, b) => rank(a) - rank(b));
}
