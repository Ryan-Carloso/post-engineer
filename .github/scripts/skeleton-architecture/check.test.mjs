import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { findViolations, run, selectSources } from './check.mjs';

const at = (path, text) => findViolations([{ path, text }]);

describe('selectSources', () => {
  it('keeps web sources and drops tests, cypress and generated files', () => {
    assert.deepEqual(
      selectSources([
        'apps/web/components/ui/skeleton-blocks.tsx',
        'apps/web/app/(main)/posts/loading-skeleton.tsx',
        'apps/web/app/(main)/posts/__tests__/loading-skeleton.test.tsx',
        'apps/web/cypress/capture-mode.ts',
        'apps/mcp/src/index.ts',
        'apps/web/node_modules/x/index.ts',
      ]),
      ['apps/web/components/ui/skeleton-blocks.tsx', 'apps/web/app/(main)/posts/loading-skeleton.tsx'],
    );
  });
});

describe('rule 1: skeleton components take no state-context props', () => {
  it('flags a skeleton sized by the currently selected month', () => {
    const violations = at(
      'apps/web/app/(main)/posts/loading-skeleton.tsx',
      'export function CalendarLoadingSkeleton({ weeks }: { weeks: number }) { return null; }',
    );
    assert.equal(violations.length, 1);
    assert.match(violations[0].message, /state-context prop "weeks"/);
  });

  it('accepts fixed skeletons with a static label or quantity props on primitives', () => {
    assert.deepEqual(
      at('apps/web/app/(main)/posts/scripts/scripts-skeleton.tsx', 'export function ScriptsListSkeleton({ label }: { label: string }) { return null; }'),
      [],
    );
    assert.deepEqual(
      at('apps/web/components/ui/skeleton-blocks.tsx', 'export function SkeletonParagraph({ lines = 2 }: { lines?: number }) { return null; }'),
      [],
    );
  });
});

describe('rule 2: the shimmer class lives in skeleton files only', () => {
  it('flags inline shimmer in a component file', () => {
    const violations = at(
      'apps/web/app/(main)/posts/day-posts.tsx',
      'const card = <div className="skeleton-shimmer h-32 rounded-xl" />;',
    );
    assert.equal(violations.length, 1);
    assert.equal(violations[0].line, 1);
  });

  it('accepts shimmer inside a *-skeleton file and the class definition', () => {
    assert.deepEqual(at('apps/web/app/(main)/posts/review/review-skeleton.tsx', 'const card = <div className="skeleton-shimmer h-28" />;'), []);
    assert.deepEqual(at('apps/web/app/globals.css', '.skeleton-shimmer { animation: none; }'), []);
  });

  it('flags shimmer written directly in a story', () => {
    const violations = at(
      'apps/web/stories/skeletons-routes.stories.tsx',
      'const card = <div className="skeleton-shimmer h-28" />;',
    );
    assert.equal(violations.length, 1);
    assert.match(violations[0].message, /stories render skeleton components/);
  });
});

describe('rule 3: stories pass no state-context props to skeletons', () => {
  it('flags a weeks control wired into the calendar skeleton', () => {
    const violations = at(
      'apps/web/stories/skeletons-routes.stories.tsx',
      'const story = <CalendarLoadingSkeleton weeks={weeks} />;',
    );
    assert.equal(violations.length, 1);
    assert.match(violations[0].message, /passes state-context prop "weeks"/);
  });
});

describe('the repository', () => {
  it('is clean', () => {
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
    assert.deepEqual(run(root), []);
  });
});
