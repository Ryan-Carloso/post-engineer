import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { PUBLIC_ROOT, describeFinding, findUnreferencedAssets, isDynamicAsset, run } from './assets.mjs';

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
