import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const WORKFLOW = readFileSync(path.join(REPOSITORY_ROOT, '.github/workflows/storybook.yml'), 'utf8');
const REPO = 'owner/project';
const SHA = 'a'.repeat(40);

function resolveScript() {
  const step = WORKFLOW.slice(WORKFLOW.indexOf('- name: Resolve preview target'));
  const lines = step.slice(step.indexOf('run: |\n') + 'run: |\n'.length).split('\n');
  const end = lines.findIndex((line) => line.trim() !== '' && !line.startsWith(' '.repeat(10)));
  return lines.slice(0, end).map((line) => line.slice(10)).join('\n');
}

function resolve({ event = 'workflow_dispatch', preview = '', prNumber = '', pull = '' }) {
  const directory = mkdtempSync(path.join(tmpdir(), 'storybook-target-'));
  try {
    const output = path.join(directory, 'output');
    const calls = path.join(directory, 'calls');
    writeFileSync(path.join(directory, 'gh'), '#!/usr/bin/env bash\nprintf "%s\\n" "$2" >> "$GH_CALLS"\nprintf "%s\\n" "$GH_PULL"\n');
    chmodSync(path.join(directory, 'gh'), 0o755);
    const result = spawnSync('bash', ['-c', resolveScript()], {
      encoding: 'utf8',
      env: {
        PATH: `${directory}:${process.env.PATH}`,
        EVENT_NAME: event,
        PREVIEW_INPUT: preview,
        PR_NUMBER: prNumber,
        REPO,
        GH_PULL: pull,
        GH_CALLS: calls,
        GITHUB_OUTPUT: output,
      },
    });
    return {
      status: result.status,
      stdout: result.stdout,
      outputs: existsSync(output) ? readFileSync(output, 'utf8') : '',
      calls: existsSync(calls) ? readFileSync(calls, 'utf8') : '',
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('storybook preview target', () => {
  it('builds a manual preview at the commit of a branch of this repository', () => {
    const result = resolve({ preview: '42', pull: `${REPO} ${SHA}` });
    assert.equal(result.status, 0, result.stdout);
    assert.equal(result.outputs, `dest=pr-42\nref=${SHA}\npr=42\n`);
    assert.equal(result.calls, `repos/${REPO}/pulls/42\n`);
  });

  it('refuses a manual preview for any other source', () => {
    for (const pull of [`someone/project ${SHA}`, ` ${SHA}`, `${REPO} `, '']) {
      const result = resolve({ preview: '42', pull });
      assert.equal(result.status, 1, pull);
      assert.equal(result.outputs, '');
      assert.match(result.stdout, /only for branches of this repository/);
    }
  });

  it('accepts only main or a pull request number', () => {
    for (const preview of ['', '0', '42/head', '../main', 'feature']) {
      const result = resolve({ preview, pull: `${REPO} ${SHA}` });
      assert.equal(result.status, 1, preview);
      assert.equal(result.calls, '');
      assert.match(result.stdout, /'main' or a pull request number/);
    }
  });

  it('keeps the main and pull request events on their own checkout', () => {
    assert.equal(resolve({ preview: 'main' }).outputs, 'dest=main\nref=\npr=\n');
    assert.equal(resolve({ event: 'push' }).outputs, 'dest=main\nref=\npr=\n');
    assert.equal(resolve({ event: 'pull_request', prNumber: '7' }).outputs, 'dest=pr-7\nref=\npr=7\n');
  });
});
