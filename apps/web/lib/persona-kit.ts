export const PERSONA_KIT_STEPS = [
  'prompts',
  'identidade',
  'personalidade',
  'roteiros',
  'contas',
  'resultados',
] as const;

export type PersonaKitStep = (typeof PERSONA_KIT_STEPS)[number];

export const PERSONA_KIT_HOME: PersonaKitStep = 'resultados';

export function isPersonaKitStep(value: unknown): value is PersonaKitStep {
  return typeof value === 'string' && (PERSONA_KIT_STEPS as readonly string[]).includes(value);
}

export function personaKitHref(personaId: string, step?: PersonaKitStep): string {
  const hub = `/personas/${encodeURIComponent(personaId)}`;
  return step === undefined ? hub : `${hub}/${step}`;
}

const PERSONA_ROUTE = new RegExp(`^/personas/([^/]+)/(?:edit|${PERSONA_KIT_STEPS.join('|')})$`);

export function personaIdFromPath(pathname: string): string | null {
  const match = PERSONA_ROUTE.exec(pathname);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}
