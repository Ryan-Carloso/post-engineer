import { useEffect, useState } from 'react';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { isSocialProvider, type SocialProvider } from '@/lib/providers/registry';
import type { CoverageGap } from '@/lib/coverage-warning';

interface PersonaCoverageResult {
  success: true;
  boundProviders: SocialProvider[];
  recentProviders: SocialProvider[];
  providersAtSameTime: SocialProvider[];
  pinterestHasBoard: boolean;
  gaps: CoverageGap[];
}

export type PersonaCoverageFetchResult = PersonaCoverageResult | { success: false; error: string };

function narrowProviders(value: unknown): SocialProvider[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is SocialProvider => isSocialProvider(entry));
}

function narrowCoverage(body: unknown): PersonaCoverageResult | null {
  if (typeof body !== 'object' || body === null) return null;
  const record = body as Record<string, unknown>;
  if (record.success !== true) return null;
  const gaps: CoverageGap[] = [];
  if (Array.isArray(record.gaps)) {
    for (const entry of record.gaps) {
      if (typeof entry !== 'object' || entry === null) continue;
      const gap = entry as Record<string, unknown>;
      if (!isSocialProvider(gap.provider)) continue;
      gaps.push({ provider: gap.provider, reason: gap.reason === 'no-board' ? 'no-board' : null });
    }
  }
  return {
    success: true,
    boundProviders: narrowProviders(record.boundProviders),
    recentProviders: narrowProviders(record.recentProviders),
    providersAtSameTime: narrowProviders(record.providersAtSameTime),
    pinterestHasBoard: record.pinterestHasBoard === true,
    gaps,
  };
}

async function fetchPersonaCoverage(personaId: string, postAt: string | null): Promise<PersonaCoverageFetchResult> {
  try {
    const params = new URLSearchParams({ personaId, ...(postAt === null ? {} : { at: postAt }) });
    const response = await fetch(`/api/persona/coverage?${params.toString()}`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      notifyIfSessionExpired(response);
      return { success: false, error: `status ${response.status}` };
    }
    const body: unknown = await response.json().catch(() => null);
    const parsed = narrowCoverage(body);
    if (parsed === null) return { success: false, error: 'unexpected response' };
    return parsed;
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function usePersonaCoverageQuery(
  personaId: string | null,
  postAt: string | null = null,
): { data: PersonaCoverageFetchResult | undefined } {
  const [entry, setEntry] = useState<{ personaId: string; postAt: string | null; result: PersonaCoverageFetchResult } | null>(null);
  useEffect(() => {
    if (personaId === null || personaId === '') return;
    let cancelled = false;
    void fetchPersonaCoverage(personaId, postAt).then((result) => {
      if (!cancelled) setEntry({ personaId, postAt, result });
    });
    return () => {
      cancelled = true;
    };
  }, [personaId, postAt]);
  return { data: entry !== null && entry.personaId === personaId && entry.postAt === postAt ? entry.result : undefined };
}
