import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const robots = readFileSync(
  join(findRepoRoot(import.meta.url), 'apps', 'web', 'public', 'robots.txt'),
  'utf8',
);

const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-User',
  'Claude-SearchBot',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
  'Meta-ExternalAgent',
  'Amazonbot',
];

const SOCIAL_BOTS = ['facebookexternalhit', 'Twitterbot', 'LinkedInBot', 'WhatsApp'];

const KNOWN_DIRECTIVES = ['user-agent', 'allow', 'disallow', 'crawl-delay', 'sitemap'];

interface Group {
  agents: string[];
  allow: string[];
  disallow: string[];
  crawlDelay: string[];
}

function directiveLines(): Array<{ directive: string; value: string }> {
  return robots
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const colon = line.indexOf(':');
      return {
        directive: line.slice(0, colon).trim().toLowerCase(),
        value: line.slice(colon + 1).trim(),
      };
    });
}

function applyDirective(group: Group, directive: string, value: string): void {
  if (directive === 'allow') group.allow.push(value);
  if (directive === 'disallow') group.disallow.push(value);
  if (directive === 'crawl-delay') group.crawlDelay.push(value);
}

function parseGroups(): Group[] {
  const groups: Group[] = [];
  let current: Group | null = null;
  let collectingAgents = false;
  for (const { directive, value } of directiveLines()) {
    if (directive === 'sitemap') continue;
    if (directive === 'user-agent') {
      if (current === null || !collectingAgents) {
        current = { agents: [], allow: [], disallow: [], crawlDelay: [] };
        groups.push(current);
      }
      current.agents.push(value);
      collectingAgents = true;
      continue;
    }
    collectingAgents = false;
    if (current === null) throw new Error(`rule before any User-agent: ${directive}`);
    applyDirective(current, directive, value);
  }
  return groups;
}

function groupFor(agent: string): Group {
  const found = parseGroups().filter((group) => group.agents.includes(agent));
  expect(found, agent).toHaveLength(1);
  return found[0];
}

function resolveGroup(agent: string): Group {
  const found = parseGroups().filter((group) => group.agents.includes(agent));
  if (found.length === 1) return found[0];
  return groupFor('*');
}

function patternToRegExp(pattern: string): RegExp {
  let source = '';
  for (const char of pattern) {
    if (char === '*') source += '.*';
    else if (char === '$') source += '$';
    else source += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}`);
}

function isAllowed(group: Group, path: string): boolean {
  let bestAllow = -1;
  let bestDisallow = -1;
  for (const pattern of group.allow) {
    if (patternToRegExp(pattern).test(path)) bestAllow = Math.max(bestAllow, pattern.length);
  }
  for (const pattern of group.disallow) {
    if (patternToRegExp(pattern).test(path)) bestDisallow = Math.max(bestDisallow, pattern.length);
  }
  if (bestAllow === -1 && bestDisallow === -1) return true;
  return bestAllow >= bestDisallow;
}

describe('robots.txt', () => {
  const wildcard = groupFor('*');

  it('has a wildcard group with Disallow rules to copy', () => {
    expect(wildcard.disallow.length).toBeGreaterThan(5);
  });

  it.each(AI_CRAWLERS)('names the AI crawler %s in its own group', (agent) => {
    const group = groupFor(agent);
    expect(group.agents).toEqual([agent]);
    expect(group.allow).toContain('/');
  });

  it.each([...AI_CRAWLERS, ...SOCIAL_BOTS])(
    'gives %s every Disallow rule of the wildcard group',
    (agent) => {
      expect(groupFor(agent).disallow).toEqual(expect.arrayContaining(wildcard.disallow));
    },
  );

  it.each([...AI_CRAWLERS, ...SOCIAL_BOTS])(
    'repeats the wildcard Crawl-delay in the %s group, which does not inherit it',
    (agent) => {
      expect(wildcard.crawlDelay).toEqual(['1']);
      expect(groupFor(agent).crawlDelay).toEqual(wildcard.crawlDelay);
    },
  );

  it('carries no comment, and the llms.txt files it no longer mentions stay at the site root', () => {
    expect(robots.split('\n').filter((line) => line.includes('#'))).toEqual([]);
    for (const name of ['llms.txt', 'llms-full.txt']) {
      const path = join(findRepoRoot(import.meta.url), 'apps', 'web', 'public', name);
      expect(existsSync(path), name).toBe(true);
      expect(readFileSync(path, 'utf8').startsWith('# Post Engineer'), name).toBe(true);
    }
  });

  it('uses only directives that robots.txt defines', () => {
    for (const { directive } of directiveLines()) {
      expect(KNOWN_DIRECTIVES, directive).toContain(directive);
    }
  });

  it('keeps the sitemap reference', () => {
    expect(robots).toContain('Sitemap: https://post-engineer.com/sitemap.xml');
  });

  it('has exactly 18 groups', () => {
    expect(parseGroups()).toHaveLength(18);
  });

  it('contains no Disallow for /docs/', () => {
    expect(robots).not.toContain('Disallow: /docs/');
  });

  it('falls back to the wildcard group for unnamed agents', () => {
    expect(resolveGroup('Googlebot')).toStrictEqual(groupFor('*'));
    expect(resolveGroup('Bingbot')).toStrictEqual(groupFor('*'));
  });

  it.each([...AI_CRAWLERS, ...SOCIAL_BOTS, '*'])(
    'allows /docs and /help paths for %s and still blocks /api and /admin',
    (agent) => {
      const group = resolveGroup(agent);
      for (const path of ['/docs', '/docs/', '/docs/mcp', '/help', '/help/primeiros-passos']) {
        expect(isAllowed(group, path), path).toBe(true);
      }
      for (const path of ['/api/x', '/admin/x']) {
        expect(isAllowed(group, path), path).toBe(false);
      }
    },
  );
});
