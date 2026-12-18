import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { mkdtempSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PUBLIC_ROOT, describeFinding, findUnreferencedAssets, isDynamicAsset, removeUnreferencedAssets, run } from './assets.mjs';

describe('findUnreferencedAssets', () => {
  it('passes an asset named by a source file', () => {
    assert.deepEqual(findUnreferencedAssets(['logo.png'], { 'apps/web/app/page.tsx': "const logo = '/logo.png';" }), []);
  });

  it('flags an asset no tracked file references', () => {
    assert.deepEqual(findUnreferencedAssets(['starter.svg'], { 'apps/web/app/page.tsx': 'export default 1;' }), ['starter.svg']);
  });

  it('does not count an asset as referenced by itself', () => {
    const texts = { [`${PUBLIC_ROOT}/notes.txt`]: 'notes.txt' };
    assert.deepEqual(findUnreferencedAssets(['notes.txt'], texts), ['notes.txt']);
  });

  it('keeps a file inside a dynamic asset directory', () => {
    assert.equal(isDynamicAsset('caracter-samples/file-1.png'), true);
    assert.deepEqual(findUnreferencedAssets(['caracter-samples/file-1.png'], {}), []);
  });

  it('does not treat a name that shares the directory prefix as dynamic', () => {
    assert.equal(isDynamicAsset('caracter-samples.svg'), false);
  });
});

describe('findUnreferencedAssets name boundaries', () => {
  it('does not count longer file names as a reference', () => {
    const texts = { 'apps/web/app/page.tsx': "const a = '/my-logo.png'; const b = '/logo.png.bak';" };
    assert.deepEqual(findUnreferencedAssets(['logo.png'], texts), ['logo.png']);
  });

  it('counts a reference with a query string or fragment', () => {
    assert.deepEqual(findUnreferencedAssets(['logo.png'], { 'a.tsx': "'/logo.png?v=2'" }), []);
    assert.deepEqual(findUnreferencedAssets(['logo.png'], { 'a.tsx': "'/logo.png#mark'" }), []);
  });

  it('does not count a longer directory name as a reference to a nested asset', () => {
    const texts = { 'apps/web/app/page.tsx': "const icon = '/my-icons/logo.png';" };
    assert.deepEqual(findUnreferencedAssets(['icons/logo.png'], texts), ['icons/logo.png']);
  });
});

describe('removeUnreferencedAssets', () => {
  it('deletes only the named public assets', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'dead-assets-'));
    mkdirSync(path.join(root, PUBLIC_ROOT), { recursive: true });
    writeFileSync(path.join(root, PUBLIC_ROOT, 'dead.png'), 'dead');
    writeFileSync(path.join(root, PUBLIC_ROOT, 'kept.png'), 'kept');
    removeUnreferencedAssets(root, ['dead.png']);
    assert.equal(existsSync(path.join(root, PUBLIC_ROOT, 'dead.png')), false);
    assert.equal(existsSync(path.join(root, PUBLIC_ROOT, 'kept.png')), true);
  });
});

describe('describeFinding', () => {
  it('names the file and the fix', () => {
    assert.match(describeFinding('starter.svg'), /starter\.svg .*delete it/);
  });
});

describe('the repository', () => {
  it('has no unreferenced public asset', () => {
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
    assert.deepEqual(run(root), []);
  });
});
