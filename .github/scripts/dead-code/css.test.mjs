import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { CSS_FILE, definedClasses, definedKeyframes, definedUtilities, describeFinding, findDeadCss, fixDeadCss, run } from './css.mjs';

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

describe('definedClasses with compound selectors, strings and comments', () => {
  it('audits descendant and compound selectors', () => {
    assert.deepEqual(definedClasses('.parent .child { color: red; }\n.alpha.beta:hover { color: blue; }\n'), ['alpha', 'beta', 'child', 'parent']);
  });

  it('ignores class-like text in comments, strings, attributes and pseudo-class arguments', () => {
    const css = [
      '/* .ghost { color: red; } */',
      '.real::after { content: ".fake { color: blue; }"; }',
      '[data-theme=".attribute"] .also-real:not(.excluded) { color: green; }',
    ].join('\n');
    assert.deepEqual(definedClasses(css), ['also-real', 'real']);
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

describe('findDeadCss name boundaries', () => {
  it('does not count a longer class name as usage of its prefix', () => {
    const findings = findDeadCss('.btn { color: red; }\n.btn-primary { color: blue; }\n', {
      'apps/web/app/page.tsx': 'className="btn-primary"',
    });
    assert.deepEqual(findings, [{ name: 'btn', kind: 'class' }]);
  });

  it('counts quoted and variant-prefixed usage', () => {
    const css = '.used { color: red; }\n.hovered { color: blue; }\n';
    const findings = findDeadCss(css, {
      'apps/web/app/page.tsx': 'className="used hover:hovered md:hovered"',
    });
    assert.deepEqual(findings, []);
  });

  it('does not count a longer keyframes or utility name as usage of its prefix', () => {
    const css = [
      '@keyframes fade { from { opacity: 0; } }',
      '@keyframes fade-in { from { opacity: 0; } }',
      '@utility chip { color: red; }',
      '@utility chip-large { color: blue; }',
      '.animate { animation: fade-in 1s; }',
    ].join('\n');
    const findings = findDeadCss(css, { 'apps/web/app/page.tsx': 'className="animate chip-large"' });
    assert.deepEqual(findings, [
      { name: 'chip', kind: 'utility' },
      { name: 'fade', kind: 'keyframes' },
    ]);
  });
});

describe('fixDeadCss', () => {
  it('removes dead rules and selectors while keeping used ones', () => {
    const css = [
      '.used, .dead { color: red; }',
      '.parent .dead-child { color: blue; }',
      '@utility dead-utility { color: green; }',
      '@keyframes dead-spin { to { transform: rotate(1turn); } }',
      '@media (prefers-reduced-motion: reduce) {',
      '  .used { animation: none; }',
      '  .dead { animation: none; }',
      '}',
      '',
    ].join('\n');
    const fixed = fixDeadCss(css, [
      { name: 'dead', kind: 'class' },
      { name: 'parent', kind: 'class' },
      { name: 'dead-child', kind: 'class' },
      { name: 'dead-utility', kind: 'utility' },
      { name: 'dead-spin', kind: 'keyframes' },
    ]);
    assert.match(fixed, /\.used \{ color: red; \}/);
    assert.doesNotMatch(fixed, /dead|parent/);
    assert.match(fixed, /@media[\s\S]*\.used \{ animation: none; \}/);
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
