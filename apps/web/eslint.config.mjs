import { dirname } from 'path'
import { fileURLToPath } from 'url'
import nextCoreWebVitals from 'eslint-config-next/core-web-vitals'
import nextTypescript from 'eslint-config-next/typescript'
import sonarjs from 'eslint-plugin-sonarjs'
import tailwind from 'eslint-plugin-tailwindcss'
import { sonarjsConfig } from '../../.github/scripts/sonarjs/eslint-sonarjs.mjs'
import { commentsPlugin, GENERATED_FILES } from '../../.github/scripts/comments/eslint-no-comments.mjs'
import { VENDORED_CALENDARCN_FILES } from '../../.github/scripts/file-size/vendored-calendarcn.mjs'
import designSystemPlugin from '../../tooling/eslint/index.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const VENDORED = [...VENDORED_CALENDARCN_FILES].map((file) => file.replace(/^apps\/web\//, ''))

const NOT_OURS = [
  ...GENERATED_FILES,
  'lib/contracts/**',
  ...VENDORED,
]

const DESIGN_IGNORES = [
  ...NOT_OURS,
  '**/__tests__/**',
  '**/*.test.*',
  '**/*.stories.*',
  '**/*.cy.*',
]

const DESIGN_UI_RULES = {
  'design/no-decorative-ui': 'error',
  'design/no-duplicate-copy': 'error',
  'design/no-generic-actions': 'error',
  'design/no-nested-modals': 'error',
  'design/no-duplicate-primary-actions': 'error',
  'design/require-accessible-inputs': 'error',
  'design/require-focus-states': 'error',
  'design/enforce-design-tokens': 'error',
  'design/enforce-url-state': 'error',
  'design/enforce-component-reuse': 'error',
  'design/consistent-ui-copy': 'error',
  'design/no-layout-shift-patterns': 'error',
  'design/consistent-loading-states': 'error',
}

const eslintConfig = [
  {
    ignores: [
      '.next/**',
      'node_modules/**',
      'coverage/**',
      'coverage-unit/**',
      'reports/**',
      'public/**',
      'storybook-static/**',
      'cypress/screenshots/**',
      'next-env.d.ts',
    ],
  },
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
            'animate-fade-in',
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
    files: ['app/**/*.{ts,tsx}', 'components/**/*.{ts,tsx}', 'hooks/**/*.{ts,tsx}', 'lib/ui.tsx'],
    ignores: DESIGN_IGNORES,
    plugins: { design: designSystemPlugin },
    rules: DESIGN_UI_RULES,
  },
  {
    files: ['lib/i18n/locales/**/*.ts'],
    ignores: DESIGN_IGNORES,
    plugins: { design: designSystemPlugin },
    rules: {
      'design/consistent-ui-copy': 'error',
      'design/no-generic-actions': 'error',
    },
  },
  {
    files: NOT_OURS,
    rules: {
      'local/no-comments': 'off',
      eqeqeq: 'off',
      'react-hooks/set-state-in-effect': 'off',
    },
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
