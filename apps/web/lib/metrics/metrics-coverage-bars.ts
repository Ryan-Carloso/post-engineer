import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/providers/registry';
import type { CoverageNetworkTotal } from './metrics-query';

export const COVERAGE_SEGMENTS = ['collected', 'waiting', 'missed', 'noTarget', 'publishFailed'] as const;
export type CoverageSegment = (typeof COVERAGE_SEGMENTS)[number];

export interface CoverageNetworkCounts {
  collected: number;
  waiting: number;
  missed: number;
  noTarget: number;
  publishFailed: number;
}

interface CoverageBarRow extends CoverageNetworkTotal {
  total: number;
  collectedPct: number;
}

export function countCoverage(
  map: Map<SocialProvider, CoverageNetworkCounts>,
  provider: SocialProvider,
  segment: CoverageSegment,
): void {
  const current = map.get(provider) ?? { collected: 0, waiting: 0, missed: 0, noTarget: 0, publishFailed: 0 };
  current[segment] += 1;
  map.set(provider, current);
}

export function coverageNetworks(map: ReadonlyMap<SocialProvider, CoverageNetworkCounts>): CoverageNetworkTotal[] {
  const networks: CoverageNetworkTotal[] = [];
  for (const provider of SOCIAL_PROVIDERS) {
    const counts = map.get(provider);
    if (counts === undefined) continue;
    networks.push({ provider, ...counts });
  }
  return networks;
}

export function coverageBarRows(networks: readonly CoverageNetworkTotal[]): CoverageBarRow[] {
  return networks.flatMap((network) => {
    const total = network.collected + network.waiting + network.missed + network.noTarget + network.publishFailed;
    if (total === 0) return [];
    const collectedPct = Math.round((network.collected / total) * 100);
    return [{ ...network, total, collectedPct }];
  });
}
