import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { findComments } from './scan.mjs';
import { isSource, run } from './check.mjs';

const found = (src, file) => findComments(src, file).map((c) => src.slice(c.start, c.end));

test('every comment-bearing file type is a lint target', () => {
  for (const file of [
    'a.ts', 'a.mts', 'a.py', '.github/workflows/ci.yml', 'a.yaml', 'a.sh', '.githooks/pre-commit', '.husky/pre-push',
    'a.sql', 'app/globals.css', 'apps/web/Dockerfile', 'apps/web/Dockerfile.dockerignore', '.gitignore',
    '.github/CODEOWNERS', 'apps/web/.env.example', 'requirements-validator.txt', 'public/robots.txt',
    'apps/web/.oxlintrc.json', '.github/pull_request_template.md', 'a.toml', 'a.html', 'a.svg',
  ]) assert.equal(isSource(file), true, file);
  for (const file of ['public/llms.txt', 'package.json', 'pnpm-lock.yaml', 'a.png', 'LICENSE']) {
    assert.equal(isSource(file), false, file);
  }
});

test('shell comments are found and quoted, expansion and heredoc hashes are not', () => {
  const src = [
    '#!/usr/bin/env bash',
    '# top',
    'echo "a # b" \'# c\' ${#x} $# a#b $((16#ff)) # tail',
    'x="$(printf %s "#" # inner',
    ')"',
    'cat <<EOF > out',
    '# kept data',
    'EOF',
    'sed "s/#//" <<< "# word"',
    '',
  ].join('\n');
  assert.deepEqual(found(src, 'a.sh'), ['# top', '# tail', '# inner']);
});

test('comments inside a python heredoc are found, hashes in its strings are not', () => {
  const src = "python3 - <<'EOF'\nx = '# no'  # yes\nEOF\n";
  assert.deepEqual(found(src, 'a.sh'), ['# yes']);
});

test('yaml comments and the shell comments of run blocks are found', () => {
  const src = [
    '# head',
    'name: "a # b" # tail',
    'jobs:',
    '  x:',
    '    steps:',
    '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
    '      - run: |',
    '          # shell',
    '          echo "# no"',
    "          python3 <<'EOF'",
    '          y = 1  # py',
    '          EOF',
    '      - with:',
    '          body: |',
    '            # markdown heading',
    '',
  ].join('\n');
  assert.deepEqual(found(src, 'a.yml'), ['# head', '# tail', '# shell', '# py']);
});

test('only the bare version of a SHA pin may follow a uses line', () => {
  const sha = '3d3c42e5aac5ba805825da76410c181273ba90b1';
  assert.deepEqual(found(`- uses: a/b@${sha} # v4.1.0\n`, 'a.yml'), []);
  assert.deepEqual(found(`- uses: a/b@${sha} # v4 pinned today\n`, 'a.yml'), ['# v4 pinned today']);
  assert.deepEqual(found('- uses: a/b@v4 # v4\n', 'a.yml'), ['# v4']);
});

test('sql comments are found, including function bodies, not string data', () => {
  const src = [
    '-- head',
    "select '-- no', \"/* no */\", E'it\\'s -- no'; /* a /* nested */ b */",
    'create function f() returns int language plpgsql as $$',
    'begin',
    '  return 1; -- body',
    'end $$;',
    "insert into t values ($p$ -- prompt data $p$);",
    '',
  ].join('\n');
  assert.deepEqual(found(src, 'a.sql'), ['-- head', '/* a /* nested */ b */', '-- body']);
});

test('css and jsonc comments are found outside strings', () => {
  assert.deepEqual(found('a { content: "/* no */"; } /* yes */\n', 'a.css'), ['/* yes */']);
  assert.deepEqual(found('{ "u": "https://x/*", // yes\n "v": 1 /* too */ }\n', 'a/.oxlintrc.json'), ['// yes', '/* too */']);
});

test('docker parser directives stay, other full-line comments go', () => {
  const src = '# syntax=docker/dockerfile:1\n# note\nFROM node\nRUN echo "#x"\n';
  assert.deepEqual(found(src, 'Dockerfile'), ['# note']);
});

test('line files report full-line comments only where inline hashes are data', () => {
  assert.deepEqual(found('# a\nKEY=v # kept\n# B=1\n', '.env.example'), ['# a', '# B=1']);
  assert.deepEqual(found('# a\n\\#file\nb#c\n', '.gitignore'), ['# a']);
  assert.deepEqual(found('/a @x # owner\n', 'CODEOWNERS'), ['# owner']);
});

test('markdown comments are found outside code spans and fences', () => {
  const src = 'a <!-- yes --> `<!-- no -->`\n```\n<!-- no -->\n```\n';
  assert.deepEqual(found(src, 'a.md'), ['<!-- yes -->']);
});

function fix(file, src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comments-'));
  try {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), src);
    const code = run(['--fix', file], dir, () => {});
    return { code, text: fs.readFileSync(path.join(dir, file), 'utf8') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('--fix strips a workflow without changing what it runs', () => {
  const result = fix('a.yml', '# h\nrun: |\n  # c\n  echo 1 # t\nother: 2 # u\n');
  assert.deepEqual(result, { code: 0, text: 'run: |\n  echo 1\nother: 2\n' });
});

test('--fix keeps data heredocs byte for byte', () => {
  const result = fix('a.sh', 'cat <<EOF\n# data\n\nEOF\n# gone\necho 1\n');
  assert.deepEqual(result, { code: 0, text: 'cat <<EOF\n# data\n\nEOF\necho 1\n' });
});

test('--fix is idempotent on every type', () => {
  for (const [file, src] of [['a.sh', 'echo 1 # a\n'], ['a.sql', 'select 1; -- a\n'], ['a.css', '/* a */\nb{}\n'], ['Dockerfile', '# a\nFROM x\n']]) {
    const once = fix(file, src);
    assert.equal(once.code, 0, file);
    assert.deepEqual(findComments(once.text, file), [], file);
  }
});
