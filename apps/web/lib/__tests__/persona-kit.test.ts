import { describe, expect, it } from 'vitest';
import {
  PERSONA_KIT_STEPS,
  isPersonaKitStep,
  personaIdFromPath,
  personaKitHref,
} from '../persona-kit';

describe('persona kit steps', () => {
  it('lists the seven steps in kit order', () => {
    expect(PERSONA_KIT_STEPS).toEqual(['pipeline', 'prompts', 'identidade', 'personalidade', 'roteiros', 'contas', 'resultados']);
  });

  it('accepts only known steps', () => {
    expect(isPersonaKitStep('personalidade')).toBe(true);
    expect(isPersonaKitStep('edit')).toBe(false);
    expect(isPersonaKitStep(undefined)).toBe(false);
  });

  it('builds step links and defaults to pipeline', () => {
    expect(personaKitHref('p-1')).toBe('/personas/p-1');
    expect(personaKitHref('p 1', 'pipeline')).toBe('/personas/p%201/pipeline');
  });
});

describe('personaIdFromPath', () => {
  it('reads the id from kit steps and the legacy edit path', () => {
    expect(personaIdFromPath('/personas/p-1/identidade')).toBe('p-1');
    expect(personaIdFromPath('/personas/p-1/prompts')).toBe('p-1');
    expect(personaIdFromPath('/personas/p%201/resultados')).toBe('p 1');
    expect(personaIdFromPath('/personas/p-1/edit')).toBe('p-1');
  });

  it('ignores other paths and broken encodings', () => {
    expect(personaIdFromPath('/personas')).toBeNull();
    expect(personaIdFromPath('/persona')).toBeNull();
    expect(personaIdFromPath('/personas/p-1/unknown')).toBeNull();
    expect(personaIdFromPath('/personas/%E0%A4%A/identidade')).toBeNull();
  });
});
