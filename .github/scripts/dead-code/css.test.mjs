import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { CSS_FILE, definedClasses, definedKeyframes, definedUtilities, describeFinding, findDeadCss, run } from './css.mjs';

const CSS = [
  '@theme {',
  '  @keyframes fade { from { opacity: 1; } to { opacity: 0; } }',
  '}',
  '.used { color: red; }',
  '.dead { color: blue; }',
  '@utility dead-utility { color: green; }',
  '@media (prefers-reduced-motion: reduce) {',
  '  .used { animation: none; }',
  '}',
].join('\n');

describe('definedClasses', () => {
  it('lists simple class selectors and skips at-rules, keyframe steps and declarations', () => {
    assert.deepEqual(definedClasses(CSS), ['dead', 'used']);
  });
});

describe('definedUtilities and definedKeyframes', () => {
  it('lists the @utility and @keyframes names', () => {
    assert.deepEqual(definedUtilities(CSS), ['dead-utility']);
    assert.deepEqual(definedKeyframes(CSS), ['fade']);
  });
});

describe('findDeadCss', () => {
  it('flags an unused class and passes a class another file uses', () => {
    const findings = findDeadCss(CSS, { 'apps/web/app/page.tsx': 'className="used"' });
    assert.deepEqual(findings.filter((finding) => finding.kind === 'class'), [{ name: 'dead', kind: 'class' }]);
  });

  it('counts an @apply as usage', () => {
    assert.deepEqual(findDeadCss('.base { color: red; }\n.other { @apply base; }\n', { 'apps/web/app/page.tsx': 'other' }), []);
  });

  it('flags an unused @utility', () => {
    const findings = findDeadCss(CSS, { 'apps/web/app/page.tsx': 'used' });
    assert.deepEqual(findings.filter((finding) => finding.kind === 'utility'), [{ name: 'dead-utility', kind: 'utility' }]);
  });

  it('flags unreferenced keyframes and passes keyframes an animation names', () => {
    const findings = findDeadCss(CSS, { 'apps/web/app/page.tsx': 'used' });
    assert.deepEqual(findings.filter((finding) => finding.kind === 'keyframes'), [{ name: 'fade', kind: 'keyframes' }]);
    const withAnimation = findDeadCss(`${CSS}\n.animate { animation: fade 1s; }\n`, { 'apps/web/app/page.tsx': 'used' });
    assert.deepEqual(withAnimation.filter((finding) => finding.kind === 'keyframes'), []);
  });
});

describe('describeFinding', () => {
  it('names the file and the fix for each kind', () => {
    assert.match(describeFinding({ name: 'x', kind: 'class' }), /\.x .*delete the rule/);
    assert.match(describeFinding({ name: 'x', kind: 'utility' }), /@utility x .*delete it/);
    assert.match(describeFinding({ name: 'x', kind: 'keyframes' }), /@keyframes x .*animation/);
    assert.ok(describeFinding({ name: 'x', kind: 'class' }).startsWith(CSS_FILE));
  });
});

describe('the repository', () => {
  it('has no dead CSS definition', () => {
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
    assert.deepEqual(run(root), []);
  });
});
