import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react-swc';
import path from 'path';

const ALL_TESTS = '**/__tests__/**/*.test.{ts,tsx}';
const NODE_TESTS = '**/__tests__/**/*.node.test.{ts,tsx}';

const HEAVY_UI_TESTS = ['**/posts/__tests__/page.test.tsx'];

const TOOLING_TESTS = [
  '**/__tests__/cypress.config.test.ts',
  '**/__tests__/storybook-main.node.test.ts',
  '**/__tests__/storybook-next-image-mock.node.test.ts',
];

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname),
      'server-only': path.resolve(__dirname, 'node_modules/next/dist/compiled/server-only/empty.js'),
    },
  },
  test: {
    globals: true,
    setupFiles: ['./test/setup.ts'],
    projects: [
      {
        extends: true,
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: [ALL_TESTS],
          exclude: [...configDefaults.exclude, NODE_TESTS, ...HEAVY_UI_TESTS, ...TOOLING_TESTS],
        },
      },
      {
        extends: true,
        test: { name: 'node', environment: 'node', include: [NODE_TESTS], exclude: [...configDefaults.exclude, ...TOOLING_TESTS] },
      },
    ],
  },
});
