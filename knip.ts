import type { KnipConfig } from 'knip';
import { VENDORED_CALENDARCN_FILES } from './.github/scripts/file-size/vendored-calendarcn.mjs';

const EXPORT_ISSUES = ['exports', 'types', 'duplicates'];

const untouchableExports = [
  ...VENDORED_CALENDARCN_FILES,
  '**/*.gen.ts',
  'apps/mcp/src/__tests__/parity/**',
];

const ignoreIssues = Object.fromEntries(untouchableExports.map((pattern) => [pattern, EXPORT_ISSUES]));

const config: KnipConfig = {
  ignoreIssues,
  ignoreBinaries: ['psql', 'mkfifo', 'vitest', 'cypress', 'next', 'stryker', 'dev', 'build-storybook'],
  workspaces: {
    '.': {
      entry: [
        '.github/scripts/**/*.test.mjs',
        '.github/scripts/frontend-ci/record-timings.mjs',
        '.github/scripts/public-copy/generate.mjs',
        'scripts/*.mjs',
        'scripts/db/*.mjs',
        'scripts/dev/**/*.mjs',
      ],
      project: ['.github/scripts/**/*.{mjs,ts}', 'scripts/**/*.mjs'],
    },
    'apps/web': {
      entry: ['scripts/*.{mjs,js}', 'scripts/backfill-dispatch.ts', 'scripts/youtube-caption-probe.ts', 'cypress/e2e/**/*.cy.ts', 'cypress/supabase/seed-native.mjs', 'vitest.stryker.config.ts', '.storybook/mocks/*.{ts,tsx}', 'stories/**/*.stories.tsx'],
      project: ['**/*.{ts,tsx,mjs,js,cjs,css}'],
      ignoreDependencies: ['babel-plugin-istanbul'],
    },
    'apps/mcp': {
      entry: ['scripts/*.mjs'],
      project: ['src/**/*.ts', 'scripts/**/*.mjs'],
    },
  },
};

export default config;
