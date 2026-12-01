import { describe, expect, it } from 'vitest';
import { isPersonaUuid, isUuid, missingScope } from '@/lib/pipeline-permissions';

describe('isUuid', () => {
  it('accepts a lowercase uuid', () => {
    expect(isUuid('11111111-1111-4111-8111-111111111111')).toBe(true);
  });

  it('accepts an uppercase uuid', () => {
    expect(isUuid('AAAAAAAA-1111-4111-8111-111111111111')).toBe(true);
  });

  it('rejects a non-uuid string', () => {
    expect(isUuid('not-a-uuid')).toBe(false);
    expect(isUuid('')).toBe(false);
  });
});

describe('isPersonaUuid', () => {
  it('validates a persona id with the same uuid shape', () => {
    expect(isPersonaUuid('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isPersonaUuid('persona-1')).toBe(false);
  });
});

describe('missingScope', () => {
  it('denies when no grants are known', () => {
    expect(missingScope(null, '11111111-1111-4111-8111-111111111111', 'publish')).toBe(true);
  });

  it('denies when the persona has no grant', () => {
    expect(missingScope([], '11111111-1111-4111-8111-111111111111', 'publish')).toBe(true);
  });

  it('denies when the grant lacks the scope', () => {
    expect(
      missingScope([{ personaId: '11111111-1111-4111-8111-111111111111', scopes: ['scripts:create'] }], '11111111-1111-4111-8111-111111111111', 'publish'),
    ).toBe(true);
  });

  it('allows when the grant holds the scope', () => {
    expect(
      missingScope([{ personaId: '11111111-1111-4111-8111-111111111111', scopes: ['publish'] }], '11111111-1111-4111-8111-111111111111', 'publish'),
    ).toBe(false);
  });
});
