import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findRepoRoot } from '../../test/repo-root';

type Transform = (source: string, options: Record<string, unknown>) => Promise<unknown>;

const repoRoot = findRepoRoot(import.meta.url);
const webRoot = join(repoRoot, 'apps/web');

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function hasTransform(value: unknown): value is { transformAsync: Transform } {
  return isRecord(value) && typeof value.transformAsync === 'function';
}

function readCoverageBabelrc(): Record<string, unknown> {
  const workflow = readFileSync(join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
  const heredoc = workflow.split("cat > .babelrc <<'EOF'")[1]?.split('EOF')[0];
  if (heredoc === undefined) throw new Error('ci.yml no longer writes the coverage .babelrc');
  const config: unknown = JSON.parse(heredoc);
  if (!isRecord(config)) throw new Error('the coverage .babelrc is not a JSON object');
  return config;
}

async function compileForCoverage(relativePath: string): Promise<string> {
  const babel: unknown = createRequire(join(webRoot, 'package.json'))('next/dist/compiled/babel/core');
  if (!hasTransform(babel)) throw new Error('next no longer ships a compiled babel core');
  const filename = join(webRoot, relativePath);
  vi.stubEnv('NODE_ENV', 'production');
  const result = await babel.transformAsync(readFileSync(filename, 'utf8'), {
    ...readCoverageBabelrc(),
    babelrc: false,
    configFile: false,
    cwd: webRoot,
    filename,
    envName: 'production',
    caller: { name: 'babel-loader', supportsStaticESM: true, isServer: false, isDev: false },
  });
  if (!isRecord(result) || typeof result.code !== 'string') throw new Error(`babel produced no code for ${relativePath}`);
  return result.code;
}

describe('cypress-coverage .babelrc', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('keeps server actions as native async functions, which next build requires', async () => {
    const code = await compileForCoverage('lib/publish-usage-action.ts');

    expect(code).toContain('async function readPublishUsage');
    expect(code).not.toContain('asyncToGenerator');
  });
});
