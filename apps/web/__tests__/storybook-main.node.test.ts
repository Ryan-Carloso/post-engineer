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
});
