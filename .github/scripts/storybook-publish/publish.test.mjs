import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'publish.sh');

function run(base, args) {
  execFileSync('bash', [script, ...args], {
    cwd: base,
    env: { ...process.env, STORYBOOK_PAGES_REMOTE: path.join(base, 'remote.git') },
    stdio: 'pipe',
  });
}

function tree(base, branch) {
  return execFileSync('git', ['--git-dir', path.join(base, 'remote.git'), 'ls-tree', '-r', '--name-only', branch], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean)
    .sort();
}

test('publish creates the branch, cleanup removes only that preview', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'storybook-publish-'));
  try {
    execFileSync('git', ['init', '-q', '--bare', path.join(base, 'remote.git')]);

    const built = path.join(base, 'built');
    mkdirSync(path.join(built, 'assets'), { recursive: true });
    writeFileSync(path.join(built, 'index.html'), '<h1>main</h1>');
    writeFileSync(path.join(built, 'assets', 'app.js'), 'main-js');
    run(base, ['publish', 'main', built, 'abc1234']);

    const builtPr = path.join(base, 'built-pr');
    mkdirSync(builtPr, { recursive: true });
    writeFileSync(path.join(builtPr, 'index.html'), '<h1>pr</h1>');
    run(base, ['publish', 'pr-42', builtPr, 'def5678']);

    assert.deepEqual(tree(base, 'storybook-previews'), [
      '.nojekyll',
      'index.html',
      'main/assets/app.js',
      'main/index.html',
      'pr-42/index.html',
    ]);

    writeFileSync(path.join(built, 'assets', 'app.js'), 'main-js-v2');
    rmSync(path.join(built, 'index.html'));
    run(base, ['publish', 'main', built, '9999999']);
    assert.deepEqual(tree(base, 'storybook-previews'), [
      '.nojekyll',
      'index.html',
      'main/assets/app.js',
      'pr-42/index.html',
    ]);

    run(base, ['cleanup', 'pr-42']);
    assert.deepEqual(tree(base, 'storybook-previews'), ['.nojekyll', 'index.html', 'main/assets/app.js']);

    const view = execFileSync(
      'git',
      ['--git-dir', path.join(base, 'remote.git'), 'show', 'storybook-previews:index.html'],
      { encoding: 'utf8' },
    );
    assert.match(view, /href="\.\/main\/"/);
    assert.doesNotMatch(view, /pr-42/);
    assert.equal(existsSync(path.join(base, 'remote.git')), true);
    assert.match(readFileSync(path.join(built, 'assets', 'app.js'), 'utf8'), /v2/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
