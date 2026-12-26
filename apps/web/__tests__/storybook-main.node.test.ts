import { describe, expect, it } from 'vitest';

import storybookConfig from '../.storybook/main';

type ViteFinal = NonNullable<typeof storybookConfig.viteFinal>;

describe('storybook main config', () => {
  it('forces the automatic JSX runtime so stories never compile to an unbound React.createElement', async () => {
    const viteFinal = storybookConfig.viteFinal;
    if (!viteFinal) throw new Error('viteFinal must be configured');

    const options = {} as Parameters<ViteFinal>[1];
    const config = await viteFinal({ esbuild: { target: 'es2020' } }, options);

    const esbuild = config?.esbuild;
    if (!esbuild) throw new Error('esbuild options must be configured');
    expect(esbuild.jsx).toBe('automatic');
    expect(esbuild.target).toBe('es2020');
  });

  it('adds valid aliases without an empty alias entry when none exist', async () => {
    const viteFinal = storybookConfig.viteFinal;
    if (!viteFinal) throw new Error('viteFinal must be configured');
    const config = await viteFinal({}, {} as Parameters<ViteFinal>[1]);
    const alias = config?.resolve?.alias;
    if (!Array.isArray(alias)) throw new Error('alias must be an array');
    expect(alias.length).toBeGreaterThan(0);
    for (const entry of alias) {
      expect(typeof entry.find === 'string' || entry.find instanceof RegExp).toBe(true);
      expect(typeof entry.replacement).toBe('string');
    }
    expect(alias.some((entry) => entry.find instanceof RegExp && entry.find.test('next/image'))).toBe(true);
  });

  it('preserves an existing alias array', async () => {
    const viteFinal = storybookConfig.viteFinal;
    if (!viteFinal) throw new Error('viteFinal must be configured');
    const config = await viteFinal(
      { resolve: { alias: [{ find: 'legacy-alias', replacement: '/legacy' }] } },
      {} as Parameters<ViteFinal>[1],
    );
    const alias = config?.resolve?.alias;
    if (!Array.isArray(alias)) throw new Error('alias must be an array');
    expect(alias).toContainEqual({ find: 'legacy-alias', replacement: '/legacy' });
  });

  it('converts an existing alias object into alias entries', async () => {
    const viteFinal = storybookConfig.viteFinal;
    if (!viteFinal) throw new Error('viteFinal must be configured');
    const config = await viteFinal(
      { resolve: { alias: { 'legacy-alias': '/legacy' } } },
      {} as Parameters<ViteFinal>[1],
    );
    const alias = config?.resolve?.alias;
    if (!Array.isArray(alias)) throw new Error('alias must be an array');
    expect(alias).toContainEqual({ find: 'legacy-alias', replacement: '/legacy' });
    expect(alias.some((entry) => typeof entry.find === 'object' && !(entry.find instanceof RegExp))).toBe(false);
  });
});
