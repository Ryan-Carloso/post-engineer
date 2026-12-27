import PersonaAvatar from '@/components/persona-avatar';
import { cn } from '@/lib/utils';
import type { SlotPersona } from './slot-persona';

export function PersonaMark({ persona, size, className }: { persona: SlotPersona; size: number; className?: string }) {
  return (
    <PersonaAvatar
      name={persona.name}
      avatarUrl={persona.avatarUrl}
      photoUrl={persona.photoUrl}
      size={size}
      className={cn('ring-2 ring-offset-1 ring-offset-card [&_span]:text-xs', persona.ring, className)}
    />
  );
}
