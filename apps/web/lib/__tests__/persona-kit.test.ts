import { describe, expect, it } from 'vitest';
import { personaIdFromPath, personaKitHref } from '../persona-kit';

describe('persona page address', () => {
  it('reads back the id it writes', () => {
    expect(personaKitHref('a b/c')).toBe('/personas/a%20b%2Fc');
    expect(personaIdFromPath(personaKitHref('a b/c'))).toBe('a b/c');
    expect(personaIdFromPath('/personas/p-1/edit')).toBe('p-1');
  });

  it.each(['/personas', '/persona', '/personas/p-1/contas', '/personas/%E0%A4%A'])('finds no persona in %s', (pathname) => {
    expect(personaIdFromPath(pathname)).toBeNull();
  });
});
