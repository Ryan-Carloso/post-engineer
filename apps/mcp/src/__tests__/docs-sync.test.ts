import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from './repo-root.js';

const srcDir = join(findRepoRoot(import.meta.url), 'apps', 'mcp', 'src');
const repoRoot = findRepoRoot(import.meta.url);

function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') out.push(...collectFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out.sort();
}

const toolNames = collectFiles(srcDir)
  .map((file) => [...readFileSync(file, 'utf8').matchAll(/registerActionTool\(\s*server,\s*'([a-z_]+)'/g)].map((m) => m[1]))
  .flat();

const docFiles: Array<{ path: string; label: string }> = [
  { path: join(repoRoot, 'apps', 'mcp', 'README.md'), label: 'apps/mcp/README.md' },
  {
    path: join(repoRoot, 'apps', 'web', 'components', 'ui', 'mcp-docs-section.tsx'),
    label: 'apps/web/components/ui/mcp-docs-section.tsx',
  },
];

const docs = docFiles.map(({ path, label }) => ({
  label,
  content: readFileSync(path, 'utf8'),
}));

describe('MCP tool docs sync', () => {
  it('registers at least one tool', () => {
    expect(toolNames.length).toBeGreaterThan(0);
    expect(toolNames).toEqual(expect.arrayContaining(['schedules', 'posts', 'insights']));
  });

  const srcFiles = collectFiles(srcDir);
  it('discoveries run over more than one source file', () => {
    expect(srcFiles.length).toBeGreaterThan(1);
  });


  it('has at least one doc surface', () => {
    expect(docs.length).toBeGreaterThan(0);
  });

  for (const { label, content } of docs) {
    it.each(toolNames)(`documents tool \`%s\` in ${label}`, (name) => {
      expect(content).toContain(name);
    });
  }
});

describe('MCP schedule window copy sync', () => {
  const windowSurfaces = [
    { label: 'apps/mcp/src/publish-existing-shape.ts', path: join(repoRoot, 'apps', 'mcp', 'src', 'publish-existing-shape.ts') },
    { label: 'apps/mcp/README.md', path: join(repoRoot, 'apps', 'mcp', 'README.md') },
  ].map(({ label, path }) => ({
    label,
    content: readFileSync(path, 'utf8'),
  }));

  for (const { label, content } of windowSurfaces) {
    it(`advertises the 3h minimum schedule window in ${label}`, () => {
      expect(content).toMatch(/3h[-–]30d/);
    });

    it(`does not advertise the old 24h schedule window in ${label}`, () => {
      expect(content).not.toMatch(/24h\s*[-–]\s*30d/);
    });
  }
});

describe('MCP npx install command sync', () => {
  const npxSurfaces = [
    { label: 'apps/mcp/README.md', path: join(repoRoot, 'apps', 'mcp', 'README.md') },
    {
      label: 'apps/web/lib/mcp-install-prompt.ts',
      path: join(repoRoot, 'apps', 'web', 'lib', 'mcp-install-prompt.ts'),
    },
    { label: 'README.md', path: join(repoRoot, 'README.md') },
    { label: 'README.pt-BR.md', path: join(repoRoot, 'README.pt-BR.md') },
  ].map(({ label, path }) => ({
    label,
    content: readFileSync(path, 'utf8'),
  }));

  for (const { label, content } of npxSurfaces) {
    it(`pins post-engineer-mcp@latest in the npx command in ${label}`, () => {
      const lines = content.split('\n');
      const packageArgLines = lines.filter((line) => line.includes('"post-engineer-mcp'));
      expect(
        packageArgLines.length,
        `${label} is expected to carry an npx install command`,
      ).toBeGreaterThan(0);
      for (const line of packageArgLines) {
        expect(line, `${label} npx package argument`).toContain('"post-engineer-mcp@latest"]');
      }
      const commandLines = lines.filter((line) => line.includes('"command"') && line.includes('npx'));
      for (const line of commandLines) {
        if (line.includes('"command": "npx"')) continue;
        expect(line, `${label} npx command line`).toContain('"post-engineer-mcp@latest"]');
      }
    });
  }
});
