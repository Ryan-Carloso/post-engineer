import { describe, expect, it } from 'vitest';

import storybookConfig from '../.storybook/main';

describe('storybook main config', () => {
  it('forces the automatic JSX runtime so stories never compile to an unbound React.createElement', async () => {
    const viteFinal = storybookConfig.viteFinal;
    if (!viteFinal) throw new Error('viteFinal must be configured');

    const config = await viteFinal({ esbuild: { target: 'es2020' } }, { configType: 'DEVELOPMENT' });

    expect(config?.esbuild?.jsx).toBe('automatic');
    expect(config?.esbuild?.target).toBe('es2020');
  });
});
