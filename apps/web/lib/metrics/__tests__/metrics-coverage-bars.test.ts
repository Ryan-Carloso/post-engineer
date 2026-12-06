import { describe, expect, it } from 'vitest';
import type { SocialProvider } from '@/lib/providers/registry';
import {
  countCoverage,
  coverageBarRows,
  coverageNetworks,
  type CoverageNetworkCounts,
} from '../metrics-coverage-bars';
import type { CoverageNetworkTotal } from '../metrics-query';

function network(overrides: Partial<CoverageNetworkTotal> = {}): CoverageNetworkTotal {
  return {
    provider: 'youtube',
    collected: 0,
    waiting: 0,
    missed: 0,
    noTarget: 0,
    publishFailed: 0,
    ...overrides,
  };
}

describe('coverageNetworks', () => {
  it('keeps provider order and omits networks that were never counted', () => {
    const counts = new Map<SocialProvider, CoverageNetworkCounts>();
    countCoverage(counts, 'instagram', 'waiting');
    countCoverage(counts, 'youtube', 'collected');
    countCoverage(counts, 'youtube', 'collected');
    expect(coverageNetworks(counts)).toEqual([
      { provider: 'youtube', collected: 2, waiting: 0, missed: 0, noTarget: 0, publishFailed: 0 },
      { provider: 'instagram', collected: 0, waiting: 1, missed: 0, noTarget: 0, publishFailed: 0 },
    ]);
  });
});

describe('coverageBarRows', () => {
  it('rounds the collected share and drops an empty network', () => {
    expect(coverageBarRows([
      network({ collected: 1, waiting: 2 }),
      network({ provider: 'instagram' }),
      network({ provider: 'threads', collected: 2, missed: 1 }),
      network({ provider: 'facebook', publishFailed: 4 }),
    ])).toEqual([
      { provider: 'youtube', collected: 1, waiting: 2, missed: 0, noTarget: 0, publishFailed: 0, total: 3, collectedPct: 33 },
      { provider: 'threads', collected: 2, waiting: 0, missed: 1, noTarget: 0, publishFailed: 0, total: 3, collectedPct: 67 },
      { provider: 'facebook', collected: 0, waiting: 0, missed: 0, noTarget: 0, publishFailed: 4, total: 4, collectedPct: 0 },
    ]);
  });

  it('reports 100 when every target was collected', () => {
    expect(coverageBarRows([network({ collected: 4 })])).toEqual([
      { provider: 'youtube', collected: 4, waiting: 0, missed: 0, noTarget: 0, publishFailed: 0, total: 4, collectedPct: 100 },
    ]);
  });
});
