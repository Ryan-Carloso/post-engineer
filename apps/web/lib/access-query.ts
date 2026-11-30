'use client';

import { useQuery } from '@tanstack/react-query';
import { computeAccessStatus, type AccessStatus } from '@/lib/access-status';
import { readPublishUsage } from '@/lib/publish-usage-action';

const ACCESS_QUERY_KEY = ['access-status'] as const;

export interface AccessSnapshot extends AccessStatus {
  publishedThisMonth: number;
  monthlyLimit: number | null;
}

export async function fetchAccessStatus(now: () => Date = () => new Date()): Promise<AccessSnapshot | null> {
  const result = await readPublishUsage();
  if (!result.success) throw new Error(`access lookup failed: ${result.error}`);
  if (result.usage === null) return null;
  const status = computeAccessStatus(
    { accessUntil: result.usage.accessUntil, subscriptionStatus: result.usage.subscriptionStatus },
    now(),
  );
  return { ...status, publishedThisMonth: result.usage.publishedThisMonth, monthlyLimit: result.usage.monthlyLimit };
}

export function useAccessQuery() {
  return useQuery<AccessSnapshot | null>({
    queryKey: ACCESS_QUERY_KEY,
    queryFn: () => fetchAccessStatus(),
    staleTime: 5 * 60_000,
  });
}
