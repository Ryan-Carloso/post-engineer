import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { commentsPlugin, NO_COMMENTS_MESSAGE } from './eslint-no-comments.mjs';

const { Linter } = createRequire(new URL('../../../apps/web/package.json', import.meta.url))('eslint');

function messages(code) {
  const linter = new Linter({ configType: 'flat' });
  const config = [{ linterOptions: { noInlineConfig: true }, plugins: { local: commentsPlugin }, rules: { 'local/no-comments': 'error' } }];
  return linter.verify(code, config).filter((message) => message.ruleId === 'local/no-comments');
}

test('reports line, block and directive comments', () => {
  const found = messages('// why\nconst a = 1;\n/* block */\n/* eslint-disable */\nconst b = 2;\n');
  assert.deepEqual(found.map((m) => m.line), [1, 3, 4]);
  assert.ok(found.every((m) => m.message === NO_COMMENTS_MESSAGE));
});

test('accepts code without comments and comment-like strings', () => {
  assert.deepEqual(messages("const url = 'https://example.com/a';\nconst glob = '/* not a comment */';\n"), []);
});

test('ignores a shebang', () => {
  assert.deepEqual(messages('#!/usr/bin/env node\nconst a = 1;\n'), []);
});
