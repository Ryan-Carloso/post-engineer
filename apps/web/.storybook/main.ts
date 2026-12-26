import type { StorybookConfig } from '@storybook/react-vite';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const config: StorybookConfig = {
  stories: ['../stories/**/*.stories.@(ts|tsx)'],
  framework: '@storybook/react-vite',
  viteFinal: async (config) => {
    config.define = {
      ...config.define,
      'process.env.NEXT_PUBLIC_SUPABASE_URL': JSON.stringify('https://example.supabase.co'),
      'process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': JSON.stringify('storybook-anon-key'),
      'process.env.VERSION': JSON.stringify('1.28.152'),
      'process.env.PR_NUMBER': JSON.stringify('152'),
      'process.env.BUILD': JSON.stringify('152'),
      'process.env.COMMIT': JSON.stringify('8f31abc'),
      'process.env.BUILT_AT': JSON.stringify('2026-01-01T00:00:00.000Z'),
    };
    config.plugins = [...(config.plugins ?? []), tailwindcss()];
    config.esbuild = { ...config.esbuild, jsx: 'automatic' };
    const existingAlias = config.resolve?.alias;
    let presetAlias: { find: string | RegExp; replacement: string }[];
    if (Array.isArray(existingAlias)) {
      presetAlias = [...existingAlias];
    } else if (existingAlias === undefined) {
      presetAlias = [];
    } else {
      presetAlias = Object.entries(existingAlias).map(([find, replacement]) => ({ find, replacement }));
    }
    config.resolve = {
      ...config.resolve,
      alias: [
        {
          find: /^posthog-node$/,
          replacement: path.join(webRoot, 'lib/server-only-browser-stub.ts'),
        },
        {
          find: /^@\/lib\/publish-usage-action$/,
          replacement: path.join(webRoot, '.storybook/mocks/publish-usage.ts'),
        },
        { find: /^next\/image$/, replacement: path.join(webRoot, '.storybook/mocks/next-image.tsx') },
        { find: /^next\/link$/, replacement: path.join(webRoot, '.storybook/mocks/next-link.tsx') },
        {
          find: /^next\/navigation$/,
          replacement: path.join(webRoot, '.storybook/mocks/next-navigation.ts'),
        },
        {
          find: /^server-only$/,
          replacement: path.join(webRoot, 'node_modules/next/dist/compiled/server-only/empty.js'),
        },
        { find: /^@\//, replacement: `${webRoot}/` },
        ...presetAlias,
      ],
    };
    return config;
  },
};

export default config;
