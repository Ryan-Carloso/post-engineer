import path from 'node:path';

const BY_EXTENSION = {
  '.ts': 'script', '.tsx': 'script', '.js': 'script', '.jsx': 'script', '.mjs': 'script', '.cjs': 'script', '.mts': 'script',
  '.py': 'python', '.yml': 'yaml', '.yaml': 'yaml', '.sh': 'shell', '.bash': 'shell', '.sql': 'sql',
  '.css': 'css', '.scss': 'css', '.jsonc': 'jsonc', '.toml': 'lines', '.md': 'markdown', '.mdx': 'markdown',
  '.html': 'markup', '.svg': 'markup', '.xml': 'markup', '.dockerignore': 'lines', '.example': 'lines',
};

const BY_NAME = [
  [/^Dockerfile$/, 'docker'],
  [/^\.(git|docker|prettier|npm|eslint)ignore$/, 'lines'],
  [/^\.(env\.example|npmrc|gitattributes|editorconfig)$/, 'lines'],
  [/^CODEOWNERS$/, 'inline-lines'],
  [/^requirements[\w.-]*\.txt$/, 'inline-lines'],
  [/^robots\.txt$/, 'inline-lines'],
  [/^\.oxlintrc\.json$/, 'jsonc'],
  [/^tsconfig[\w.-]*\.json$/, 'jsonc'],
];

const HOOK_DIRECTORY = /(^|\/)\.(githooks|husky)\/[^/.]+$/;

export function languageOf(file) {
  const name = path.posix.basename(file);
  if (name === 'pnpm-lock.yaml') return null;
  for (const [pattern, language] of BY_NAME) if (pattern.test(name)) return language;
  if (HOOK_DIRECTORY.test(file)) return 'shell';
  return BY_EXTENSION[path.posix.extname(name)] ?? null;
}
