import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  METRICS_FILTER_MAX_LENGTH,
  METRICS_NONE,
  METRICS_PROVIDERS,
  METRICS_WINDOWS,
  YOUTUBE_VIDEO_ID,
} from '../limits.js';
import { findRepoRoot } from './repo-root.js';

const repoRoot = findRepoRoot(import.meta.url);
const webLib = join(repoRoot, 'apps', 'web', 'lib');
const metricsQuery = readFileSync(join(webLib, 'metrics', 'metrics-query.ts'), 'utf8');
const contract = readFileSync(join(repoRoot, 'shared', 'contracts', 'metrics.ts'), 'utf8');
const registry = readFileSync(join(webLib, 'providers', 'registry.ts'), 'utf8');
const youtubeAnalytics = readFileSync(join(webLib, 'youtube-analytics.ts'), 'utf8');

describe('get_post_metrics contract sync with GET /api/metrics', () => {
  it('uses the same filter max length', () => {
    expect(contract).toContain(`export const METRICS_FILTER_MAX_LENGTH = ${METRICS_FILTER_MAX_LENGTH};`);
  });

  it('uses the same null-filter sentinel', () => {
    expect(contract).toContain(`export const METRICS_NONE = '${METRICS_NONE}';`);
  });

  it('reads the same window list, and only the route widens to the readable set', () => {
    const list = METRICS_WINDOWS.map((w) => `'${w}'`).join(', ');
    expect(contract).toContain(`export const METRICS_WINDOWS = [${list}] as const`);
    expect(metricsQuery).toContain("from '@/lib/contracts/metrics'");
    expect(metricsQuery).toMatch(/\bMETRICS_WINDOWS,/);
    expect(contract).toContain('if (!isReadableMetricsWindow(window))');
  });

  it('validates retention-curve video ids with the same pattern', () => {
    expect(youtubeAnalytics).toContain(`const VIDEO_ID = /${YOUTUBE_VIDEO_ID.source}/;`);
  });

  it('accepts the same providers: both read the one shared list', () => {
    expect(METRICS_PROVIDERS).toContain('fanvue');
    expect(registry).toContain("import { SOCIAL_PROVIDERS, isSocialProvider, type SocialProvider } from '@/lib/contracts/providers';");
  });
});
