import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EVALUATE = fileURLToPath(new URL('./evaluate.mjs', import.meta.url));

describe('evaluate.mjs CLI', () => {
  let tmp;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-gates-eval-'));
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  function run(args) {
    try {
      execFileSync('node', [EVALUATE, ...args], { encoding: 'utf8' });
      return 0;
    } catch (err) {
      return err.status;
    }
  }

  it('creates a missing output directory and exits 0 when no UI files changed', () => {
    const out = path.join(tmp, 'nested', 'dir', 'findings.json');
    const code = run(['--ui-files', '', '--out', out]);
    assert.equal(code, 0);
    const findings = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(findings.pass, true);
    assert.equal(findings.vitest.status, 'na');
  });

  function mutationReport(...files) {
    const path_ = path.join(tmp, 'mutation.json');
    const report = {
      files: Object.fromEntries(files.map((file) => [file, { mutants: [{ status: 'Killed' }] }])),
    };
    fs.writeFileSync(path_, JSON.stringify(report));
    return path_;
  }

  function cobertura(...entries) {
    const path_ = path.join(tmp, 'cobertura.xml');
    const classes = entries
      .map(([file, lines]) => {
        const body = lines > 0
          ? `<lines><line number="1" hits="1" branch="false"/></lines>`
          : '';
        return `<class name="x" filename="${file}">${body}</class>`;
      })
      .join('');
    fs.writeFileSync(path_, `<coverage><packages><package>${classes}</package></packages></coverage>`);
    return path_;
  }

  function lcov(...entries) {
    const path_ = path.join(tmp, 'lcov.info');
    const body = entries
      .map(([file, hits]) => `SF:${file}\nDA:1,${hits}\nend_of_record\n`)
      .join('');
    fs.writeFileSync(path_, body);
    return path_;
  }

  it('fails closed (exit 1) when UI files changed but reports are missing', () => {
    const out = path.join(tmp, 'findings.json');
    const code = run([
      '--ui-files',
      'apps/web/app/page.tsx',
      '--cobertura',
      path.join(tmp, 'nope.xml'),
      '--lcov',
      path.join(tmp, 'nope.info'),
      '--mutation',
      path.join(tmp, 'nope.json'),
      '--out',
      out,
    ]);
    assert.equal(code, 1);
    const findings = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(findings.pass, false);
    assert.equal(findings.vitest.status, 'missing');
  });

  it('fails closed when a changed UI file is absent from the vitest coverage report', () => {
    const out = path.join(tmp, 'findings.json');
    const code = run([
      '--ui-files',
      'apps/web/app/page.tsx',
      '--cobertura',
      cobertura(['apps/web/app/other.tsx', 1]),
      '--lcov',
      lcov(['apps/web/app/page.tsx', 1]),
      '--mutation',
      mutationReport('apps/web/app/page.tsx'),
      '--out',
      out,
    ]);
    assert.equal(code, 1);
    const findings = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(findings.pass, false);
    assert.equal(findings.vitest.status, 'missing');
    assert.deepEqual(findings.vitest.missing, ['apps/web/app/page.tsx']);
    assert.match(findings.vitest.reason, /missing changed UI files/);
    assert.equal(findings.cypress.status, 'pass');
  });

  it('fails closed when a changed UI file is absent from the cypress coverage report', () => {
    const out = path.join(tmp, 'findings.json');
    const code = run([
      '--ui-files',
      'apps/web/app/page.tsx,apps/web/components/Uncovered.tsx',
      '--cobertura',
      cobertura(['apps/web/app/page.tsx', 1], ['apps/web/components/Uncovered.tsx', 0]),
      '--lcov',
      lcov(['apps/web/app/page.tsx', 1]),
      '--mutation',
      mutationReport('apps/web/app/page.tsx'),
      '--out',
      out,
    ]);
    assert.equal(code, 1);
    const findings = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(findings.pass, false);
    assert.equal(findings.vitest.status, 'pass');
    assert.equal(findings.cypress.status, 'missing');
    assert.deepEqual(findings.cypress.missing, ['apps/web/components/Uncovered.tsx']);
    assert.match(findings.cypress.reason, /missing in-scope UI files/);
  });
});
