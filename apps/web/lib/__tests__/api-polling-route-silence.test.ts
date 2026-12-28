import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { findRepoRoot } from '../../test/repo-root';

const apiDir = join(findRepoRoot(import.meta.url), 'apps', 'web', 'app', 'api');

const POLLING_ROUTE_LABELS = new Set([
  'GET /api/account',
  'GET /api/api-keys',
  'GET /api/comment-notices',
  'GET /api/metrics',
  'GET /api/persona/list',
  'GET /api/posts/[id]',
  'GET /api/prompts',
  'GET /api/schedule',
  'GET /api/schedule/slots/[slotId]',
  'GET /api/schedule/status',
  'GET /api/version',
]);

function collectRouteFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectRouteFiles(full));
    } else if (entry.isFile() && entry.name === 'route.ts') {
      out.push(full);
    }
  }
  return out.sort();
}

function extractWrapperCalls(content: string): string[] {
  const calls: string[] = [];
  const marker = 'withApiErrorReporting(';
  let from = 0;
  while (true) {
    const start = content.indexOf(marker, from);
    if (start === -1) break;
    let depth = 0;
    let i = start + marker.length - 1;
    for (; i < content.length; i++) {
      if (content[i] === '(') depth++;
      else if (content[i] === ')') {
        depth--;
        if (depth === 0) break;
      }
    }
    calls.push(content.slice(start, i + 1));
    from = i + 1;
  }
  return calls;
}

interface WrappedCall {
  file: string;
  label: string;
  text: string;
  searchText: string;
}

function resolveConstObjects(text: string, constObjects: Map<string, string>): string[] {
  return [...text.matchAll(/[A-Za-z_$][\w$]*/g)]
    .map((m) => constObjects.get(m[0]))
    .filter((value): value is string => value !== undefined);
}

function collectConstMaps(content: string): { strings: Map<string, string>; objects: Map<string, string> } {
  const strings = new Map<string, string>();
  for (const m of content.matchAll(/const ([A-Za-z_$][\w$]*) = '([^']+)'/g)) {
    strings.set(m[1], m[2]);
  }
  const objects = new Map<string, string>();
  for (const m of content.matchAll(/const ([A-Za-z_$][\w$]*) = (\{[^}]*\})/g)) {
    objects.set(m[1], m[2]);
  }
  return { strings, objects };
}

function collectWrappedCalls(): WrappedCall[] {
  const calls: WrappedCall[] = [];
  for (const file of collectRouteFiles(apiDir)) {
    const content = readFileSync(file, 'utf8');
    const { strings: constStrings, objects: constObjects } = collectConstMaps(content);
    for (const text of extractWrapperCalls(content)) {
      const m = /withApiErrorReporting\(\s*(?:'([^']+)'|([A-Za-z_$][\w$]*))/.exec(text);
      const label = m === null
        ? undefined
        : m[1] !== undefined
          ? m[1]
          : constStrings.get(m[2]);
      if (label === undefined) {
        throw new Error(`${relative(apiDir, file)}: unresolvable withApiErrorReporting label`);
      }
      const resolvedObjects = resolveConstObjects(text, constObjects);
      calls.push({
        file: relative(apiDir, file),
        label,
        text,
        searchText: [text, ...resolvedObjects].join('\n'),
      });
    }
  }
  return calls;
}

const wrappedCalls = collectWrappedCalls();
const silenced = wrappedCalls.filter((call) => /reportSuccess\s*:\s*false/.test(call.searchText));

describe('api polling-route silence', () => {
  it('every polling route opts out of the 2xx success event', () => {
    const missing: string[] = [];
    for (const label of POLLING_ROUTE_LABELS) {
      const calls = wrappedCalls.filter((call) => call.label === label);
      if (calls.length === 0) {
        missing.push(`${label}: no withApiErrorReporting call found`);
        continue;
      }
      for (const call of calls) {
        if (!/reportSuccess\s*:\s*false/.test(call.searchText)) {
          missing.push(`${call.file}: ${label} reports a success event per poll`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('no other route silences its success event (real actions stay reported)', () => {
    const offending = silenced
      .filter((call) => !POLLING_ROUTE_LABELS.has(call.label))
      .map((call) => `${call.file}: ${call.label}`);
    expect(offending).toEqual([]);
  });

  it('the polling list names routes that exist (a renamed label must be noticed)', () => {
    const labels = new Set(wrappedCalls.map((call) => call.label));
    for (const label of POLLING_ROUTE_LABELS) {
      expect(labels.has(label), `${label} is on the polling list but no route declares it`).toBe(true);
    }
  });
});
