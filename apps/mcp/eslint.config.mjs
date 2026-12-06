import sonarjs from 'eslint-plugin-sonarjs';
import tseslint from 'typescript-eslint';
import { sonarjsConfig } from '../../.github/scripts/sonarjs/eslint-sonarjs.mjs';
import { commentsPlugin, GENERATED_FILES } from '../../.github/scripts/comments/eslint-no-comments.mjs';

export default [
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    ignores: [...GENERATED_FILES, 'src/contracts/**'],
    linterOptions: { noInlineConfig: true },
    plugins: { local: commentsPlugin },
    rules: {
      'local/no-comments': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      eqeqeq: ['error', 'always'],
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': true }],
    },
  },
  ...sonarjsConfig({
    plugin: sonarjs,
    app: 'mcp',
    files: ['src/**/*.ts'],
    testFiles: ['src/**/__tests__/**', 'src/**/*.test.ts'],
    ignores: [...GENERATED_FILES, 'src/contracts/**'],
  }),
];
