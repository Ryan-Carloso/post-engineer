import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isMainModule } from '../run-main';

describe('isMainModule', () => {
  it('matches the module run as the entry file', () => {
    expect(isMainModule(pathToFileURL('/repo/scripts/probe.ts').href, '/repo/scripts/probe.ts')).toBe(true);
  });

  it('does not match another entry file or no entry', () => {
    expect(isMainModule(pathToFileURL('/repo/scripts/probe.ts').href, '/repo/scripts/other.ts')).toBe(false);
    expect(isMainModule(pathToFileURL('/repo/scripts/probe.ts').href, undefined)).toBe(false);
  });
});
