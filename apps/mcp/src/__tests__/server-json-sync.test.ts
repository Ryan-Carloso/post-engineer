import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from './repo-root.js';

const here = dirname(fileURLToPath(import.meta.url));
const mcpRoot = join(here, '..', '..');
const repoRoot = findRepoRoot(import.meta.url);

type ServerJson = {
  name: string;
  version: string;
  description: string;
  packages: Array<{
    registryType: string;
    identifier: string;
    version: string;
    environmentVariables: Array<{ name: string; isRequired: boolean; isSecret: boolean }>;
  }>;
};

const pkg: { name: string; mcpName: string; version: string } = JSON.parse(
  readFileSync(join(mcpRoot, 'package.json'), 'utf8'),
);
const server: ServerJson = JSON.parse(readFileSync(join(mcpRoot, 'server.json'), 'utf8'));
const requireApiKeyTs = readFileSync(join(repoRoot, 'apps', 'mcp', 'src', 'require-api-key.ts'), 'utf8');

describe('server.json (MCP Registry metadata)', () => {
  it('uses the package mcpName as the registry name', () => {
    expect(server.name).toBe(pkg.mcpName);
  });

  it('keeps the server and npm package versions equal to package.json', () => {
    expect(server.version).toBe(pkg.version);
    expect(server.packages).toHaveLength(1);
    expect(server.packages[0].version).toBe(pkg.version);
  });

  it('points at the published npm package', () => {
    expect(server.packages[0].registryType).toBe('npm');
    expect(server.packages[0].identifier).toBe(pkg.name);
  });

  it('keeps the description within the registry limit of 100 characters', () => {
    expect(server.description.length).toBeGreaterThan(0);
    expect(server.description.length).toBeLessThanOrEqual(100);
  });

  it('declares the API key the server requires as a required secret', () => {
    expect(requireApiKeyTs.includes("'POST_ENGINEER_API_KEY is required'")).toBe(true);
    const key = server.packages[0].environmentVariables.find(
      (v) => v.name === 'POST_ENGINEER_API_KEY',
    );
    expect(key).toEqual(expect.objectContaining({ isRequired: true, isSecret: true }));
  });
});

describe('release workflow keeps server.json in step', () => {
  const release = readFileSync(join(repoRoot, '.github/workflows/release-mcp.yml'), 'utf8');
  const stamp = readFileSync(join(repoRoot, '.github/scripts/mcp-release-stamp.sh'), 'utf8');

  it('the stamp rewrites package.json and both server.json versions', () => {
    expect(stamp.includes('pkg.version = version;')).toBe(true);
    expect(stamp.includes('server.version = version;')).toBe(true);
    expect(stamp.includes('server.packages[0].version = version;')).toBe(true);
  });

  it('stamps before building, and the registry job publishes the stamped server.json from the build', () => {
    const stampStep = release.indexOf('bash .github/scripts/mcp-release-stamp.sh');
    const build = release.indexOf('run: pnpm build');
    expect(stampStep).toBeGreaterThan(-1);
    expect(stampStep).toBeLessThan(build);
    const upload = release.indexOf('name: mcp-server-json');
    expect(upload).toBeGreaterThan(stampStep);
    const registryJob = release.indexOf('\n  registry:\n');
    const registryDownload = release.indexOf('name: mcp-server-json', registryJob);
    expect(registryDownload).toBeGreaterThan(registryJob);
    expect(registryDownload).toBeLessThan(release.indexOf('./mcp-publisher publish'));
  });

  it('release publishes to the MCP Registry after npm, with OIDC login', () => {
    const npmPublish = release.indexOf('npm publish "$TARBALL" --provenance --access public');
    const registryPublish = release.indexOf('./mcp-publisher publish');
    expect(npmPublish).toBeGreaterThan(-1);
    expect(registryPublish).toBeGreaterThan(npmPublish);
    expect(release.includes('./mcp-publisher login github-oidc')).toBe(true);
    const verify = release.indexOf('- name: Verify server.json matches the package');
    expect(verify).toBeGreaterThan(-1);
    expect(verify).toBeLessThan(npmPublish);
    expect(release.includes('id-token: write')).toBe(true);
  });
});
