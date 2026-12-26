export function personaTransitionName(personaId: string): string {
  return `persona-${personaId.replace(/[^\w-]/g, '_')}`;
}
