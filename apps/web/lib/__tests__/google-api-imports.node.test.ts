import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { findRepoRoot } from '../../test/repo-root';

vi.mock('googleapis', () => {
  throw new Error('the whole googleapis package was loaded');
});
vi.mock('@/lib/scheduler-jobs', () => {
  throw new Error('the scheduler jobs were loaded');
});

const WEB_ROOT = join(findRepoRoot(import.meta.url), 'apps', 'web');
const SKIPPED_DIRECTORIES = new Set(['node_modules', '.next', '.stryker-tmp', 'coverage', '__tests__']);
const GOOGLEAPIS_SPECIFIER = /(?:\bfrom|\bimport|\bimport\(|\brequire\()\s*['"](googleapis(?:\/[^'"]*)?)['"]/g;
const SINGLE_API_ENTRY = /^googleapis\/build\/src\/apis\/\w+\/index\.js$/;

function wideImports(source: string): string[] {
  return [...source.matchAll(GOOGLEAPIS_SPECIFIER)]
    .map((match) => match[1])
    .filter((specifier) => !SINGLE_API_ENTRY.test(specifier));
}

function sourceFilesUnder(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      return SKIPPED_DIRECTORIES.has(entry.name) ? [] : sourceFilesUnder(join(directory, entry.name));
    }
    return /\.(?:ts|tsx|mjs|js)$/.test(entry.name) ? [join(directory, entry.name)] : [];
  });
}

describe('googleapis import gate', () => {
  it('flags the package root and a directory import that plain Node cannot resolve', () => {
    expect(wideImports("import { google } from 'googleapis';")).toEqual(['googleapis']);
    expect(wideImports('const { google } = await import("googleapis");')).toEqual(['googleapis']);
    expect(wideImports("const { google } = require('googleapis');")).toEqual(['googleapis']);
    expect(wideImports("import { youtube } from 'googleapis/build/src/apis/youtube';")).toEqual([
      'googleapis/build/src/apis/youtube',
    ]);
  });

  it('allows the entry file of a single API and unrelated strings', () => {
    expect(wideImports("import { youtube } from 'googleapis/build/src/apis/youtube/index.js';")).toEqual([]);
    expect(wideImports("serverExternalPackages: ['googleapis', 'sharp']")).toEqual([]);
  });

  it('keeps every web source file on single-API imports', () => {
    const files = sourceFilesUnder(WEB_ROOT);
    expect(files.map((file) => relative(WEB_ROOT, file))).toContain(join('lib', 'youtube.ts'));
    const offenders = files.flatMap((file) =>
      wideImports(readFileSync(file, 'utf8')).map((specifier) => `${relative(WEB_ROOT, file)}: ${specifier}`));
    expect(offenders).toEqual([]);
  });
});

describe('single-API Google clients', () => {
  const request = vi.fn();
  const auth = { request } as never;

  beforeEach(() => {
    request.mockReset().mockResolvedValue({ data: {} });
  });

  it('builds the real YouTube client without loading the whole package', async () => {
    const { getYouTubeClient } = await import('@/lib/youtube');
    await getYouTubeClient(auth).videos.list({ part: ['snippet'], id: ['video-1'] });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'GET',
      url: 'https://youtube.googleapis.com/youtube/v3/videos',
    }));
  });

  it('builds the real YouTube Analytics client without loading the whole package', async () => {
    const { queryVideoStats } = await import('@/lib/youtube-analytics');
    await queryVideoStats(auth, { videoId: 'video-1', startDate: '2026-10-01', endDate: '2026-10-08' });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'GET',
      url: 'https://youtubeanalytics.googleapis.com/v2/reports',
    }));
  });
});

describe('GET /api/version imports', () => {
  it('reads the scheduler flag without loading the scheduler jobs', async () => {
    const { GET } = await import('@/app/api/version/route');
    expect(GET).toBeTypeOf('function');
  });
});
