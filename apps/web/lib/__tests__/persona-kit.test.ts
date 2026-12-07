import { describe, expect, it } from 'vitest';
import {
  PERSONA_KIT_STEPS,
  isPersonaKitStep,
  personaIdFromPath,
  personaKitDoneCount,
  personaKitHref,
  personaKitHue,
  personaKitProgress,
  type PersonaKitSignals,
} from '../persona-kit';

const UNKNOWN: PersonaKitSignals = {
  hasPhoto: null,
  hasIdentityCard: null,
  hasBible: null,
  linkedPrompts: null,
  pipelineValid: null,
  boundAccounts: null,
  publishedPosts: null,
};

describe('persona kit steps', () => {
  it('lists the six steps in kit order', () => {
    expect(PERSONA_KIT_STEPS).toEqual(['pipeline', 'identidade', 'personalidade', 'roteiros', 'contas', 'resultados']);
  });

  it('accepts only known steps', () => {
    expect(isPersonaKitStep('personalidade')).toBe(true);
    expect(isPersonaKitStep('edit')).toBe(false);
    expect(isPersonaKitStep(undefined)).toBe(false);
  });

  it('builds step links and defaults to pipeline', () => {
    expect(personaKitHref('p-1')).toBe('/personas/p-1/pipeline');
    expect(personaKitHref('p 1', 'pipeline')).toBe('/personas/p%201/pipeline');
  });
});

describe('personaIdFromPath', () => {
  it('reads the id from kit steps and the legacy edit path', () => {
    expect(personaIdFromPath('/personas/p-1/identidade')).toBe('p-1');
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

describe('personaKitProgress', () => {
  it('keeps unknown signals apart from missing work', () => {
    const progress = personaKitProgress(UNKNOWN);
    expect(Object.values(progress).every((state) => state === 'unknown')).toBe(true);
    expect(personaKitDoneCount(progress)).toBe(0);
  });

  it('needs a photo and an identity card for identidade', () => {
    expect(personaKitProgress({ ...UNKNOWN, hasPhoto: true, hasIdentityCard: true }).identidade).toBe('done');
    expect(personaKitProgress({ ...UNKNOWN, hasPhoto: false, hasIdentityCard: null }).identidade).toBe('todo');
    expect(personaKitProgress({ ...UNKNOWN, hasPhoto: true, hasIdentityCard: null }).identidade).toBe('unknown');
  });

  it('marks count steps done from one item', () => {
    const progress = personaKitProgress({
      ...UNKNOWN,
      hasBible: true,
      linkedPrompts: 0,
      pipelineValid: false,
      boundAccounts: 2,
      publishedPosts: 1,
    });
    expect(progress).toMatchObject({
      personalidade: 'done',
      roteiros: 'todo',
      pipeline: 'todo',
      contas: 'done',
      resultados: 'done',
    });
    expect(personaKitDoneCount(progress)).toBe(3);
  });
});

describe('personaKitHue', () => {
  it('is stable and inside the color wheel', () => {
    const hue = personaKitHue('11111111-1111-4111-8111-111111111111');
    expect(hue).toBe(personaKitHue('11111111-1111-4111-8111-111111111111'));
    expect(hue).toBeGreaterThanOrEqual(0);
    expect(hue).toBeLessThan(360);
    expect(personaKitHue('a')).not.toBe(personaKitHue('b'));
  });
});
