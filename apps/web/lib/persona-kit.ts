export const PERSONA_KIT_STEPS = [
  'pipeline',
  'identidade',
  'personalidade',
  'roteiros',
  'contas',
  'resultados',
] as const;

export type PersonaKitStep = (typeof PERSONA_KIT_STEPS)[number];

export const DEFAULT_PERSONA_KIT_STEP: PersonaKitStep = 'pipeline';

export function isPersonaKitStep(value: unknown): value is PersonaKitStep {
  return typeof value === 'string' && (PERSONA_KIT_STEPS as readonly string[]).includes(value);
}

export function personaKitHref(personaId: string, step: PersonaKitStep = DEFAULT_PERSONA_KIT_STEP): string {
  return `/personas/${encodeURIComponent(personaId)}/${step}`;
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

export interface PersonaKitSignals {
  hasPhoto: boolean | null;
  hasIdentityCard: boolean | null;
  hasBible: boolean | null;
  linkedPrompts: number | null;
  pipelineValid: boolean | null;
  boundAccounts: number | null;
  publishedPosts: number | null;
}

export type PersonaKitStepState = 'done' | 'todo' | 'unknown';

function both(a: boolean | null, b: boolean | null): PersonaKitStepState {
  if (a === false || b === false) return 'todo';
  if (a === null || b === null) return 'unknown';
  return 'done';
}

function flag(value: boolean | null): PersonaKitStepState {
  if (value === null) return 'unknown';
  return value ? 'done' : 'todo';
}

function atLeastOne(count: number | null): PersonaKitStepState {
  if (count === null) return 'unknown';
  return count > 0 ? 'done' : 'todo';
}

export function personaKitProgress(signals: PersonaKitSignals): Record<PersonaKitStep, PersonaKitStepState> {
  return {
    identidade: both(signals.hasPhoto, signals.hasIdentityCard),
    personalidade: flag(signals.hasBible),
    roteiros: atLeastOne(signals.linkedPrompts),
    pipeline: flag(signals.pipelineValid),
    contas: atLeastOne(signals.boundAccounts),
    resultados: atLeastOne(signals.publishedPosts),
  };
}

export function personaKitDoneCount(progress: Record<PersonaKitStep, PersonaKitStepState>): number {
  return PERSONA_KIT_STEPS.filter((step) => progress[step] === 'done').length;
}

export function personaKitHue(personaId: string): number {
  let hash = 0;
  for (const char of personaId) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  }
  return hash % 360;
}
