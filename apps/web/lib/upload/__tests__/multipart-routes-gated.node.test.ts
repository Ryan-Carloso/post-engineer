import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

import { findRepoRoot } from '@/test/repo-root';

const WEB_ROOT = join(findRepoRoot(import.meta.url), 'apps', 'web');

const UNGATED_FORM_READERS = [
  'app/api/persona/route.ts',
  'app/oauth/approve/route.ts',
  'app/oauth/token/route.ts',
  'lib/connect-fields.ts',
];

const BODY_HELPER = 'lib/request-body.ts';
const DIRECT_FORM_DATA = '.formData()';
const FORM_HELPER = /\bread(?:Request|Bounded)Form\(/;
const DIRECT_BODY = /\b(?:request|req)\.(?:json|text|formData|arrayBuffer|blob)\(\)/;

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry !== '__tests__') found.push(...sourceFiles(path));
    } else if (path.endsWith('.ts') || path.endsWith('.tsx')) {
      found.push(path);
    }
  }
  return found;
}

const SOURCES = ['app/api', 'app/oauth', 'lib']
  .flatMap((dir) => sourceFiles(join(WEB_ROOT, dir)))
  .map((file) => ({ file: relative(WEB_ROOT, file), text: readFileSync(file, 'utf8') }));

function filesWhere(matches: (text: string) => boolean): string[] {
  return SOURCES.filter(({ text }) => matches(text)).map(({ file }) => file).sort();
}

describe('request body reads', () => {
  it('reads a form only in the bounded helper', () => {
    expect(filesWhere((text) => text.includes(DIRECT_FORM_DATA))).toEqual([BODY_HELPER]);
  });

  it('keeps every other reader of a bounded form in the known list', () => {
    expect(filesWhere((text) => FORM_HELPER.test(text)).filter((file) => file !== BODY_HELPER)).toEqual(
      [...UNGATED_FORM_READERS].sort(),
    );
  });

  it('never reads a whole request body without a limit', () => {
    expect(filesWhere((text) => DIRECT_BODY.test(text))).toEqual([]);
  });
});
