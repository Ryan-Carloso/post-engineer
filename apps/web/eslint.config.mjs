import { dirname } from 'path'
import { fileURLToPath } from 'url'
import nextCoreWebVitals from 'eslint-config-next/core-web-vitals'
import nextTypescript from 'eslint-config-next/typescript'
import sonarjs from 'eslint-plugin-sonarjs'
import tailwind from 'eslint-plugin-tailwindcss'
import { sonarjsConfig } from '../../.github/scripts/sonarjs/eslint-sonarjs.mjs'
import { commentsPlugin, GENERATED_FILES } from '../../.github/scripts/comments/eslint-no-comments.mjs'
import { VENDORED_CALENDARCN_FILES } from '../../.github/scripts/file-size/vendored-calendarcn.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const NOT_OURS = [
  ...GENERATED_FILES,
  'lib/contracts/**',
  ...[...VENDORED_CALENDARCN_FILES].map((file) => file.replace(/^apps\/web\//, '')),
]

const eslintConfig = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx', '**/*.svelte', '**/*.vue'],
    linterOptions: { noInlineConfig: true },
    plugins: {
      tailwindcss: tailwind,
      local: commentsPlugin,
    },
    settings: {
      tailwindcss: {
        cssConfigPath: `${__dirname}/app/globals.css`,
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          vars: 'all',
          args: 'after-used',
          argsIgnorePattern: '^_',
          ignoreRestSiblings: true,
          varsIgnorePattern: '^_',
        },
      ],
      'no-unused-vars': 'off',
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': true }],
      '@typescript-eslint/no-namespace': ['error', { allowDeclarations: true }],
      'no-unused-expressions': [
        'error',
        {
          allowShortCircuit: false,
          allowTernary: false,
          allowTaggedTemplates: false,
        },
      ],
      '@typescript-eslint/no-unused-expressions': [
        'error',
        {
          allowShortCircuit: false,
          allowTernary: false,
          allowTaggedTemplates: false,
        },
      ],
      indent: ['error', 2, { SwitchCase: 1 }],
      '@typescript-eslint/no-explicit-any': 'error',
      'local/no-comments': 'error',
      eqeqeq: ['error', 'always'],
      '@typescript-eslint/no-non-null-assertion': 'warn',
      ...tailwind.configs.recommended.rules,
      'tailwindcss/no-custom-classname': [
        'warn',
        {
          whitelist: [
            'skeleton-shimmer',
            'published-success',
            'published-success-ring',
            'published-success-check',
            'published-success-dot',
            'inputs',
            'text-md',
            'leading-1.08',
            'leading-1.05',
            'border-border',
          ],
        },
      ],
    },
  },
  ...sonarjsConfig({
    plugin: sonarjs,
    app: 'web',
    files: ['**/*.ts', '**/*.tsx'],
    testFiles: ['**/__tests__/**', '**/*.test.ts', '**/*.test.tsx'],
    ignores: NOT_OURS,
  }),
  {
    files: NOT_OURS,
    rules: { 'local/no-comments': 'off', eqeqeq: 'off' },
  },
  {
    files: ['**/__tests__/**/*.tsx'],
    rules: {
      '@next/next/no-img-element': 'off',
    },
  },
  {
    files: ['app/layout.tsx'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
]

export default eslintConfig
