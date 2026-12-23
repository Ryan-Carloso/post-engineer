'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

export interface UrlState {
  get: (key: string) => string | null;
  setParam: (key: string, value: string | null) => void;
  setParams: (changes: Readonly<Record<string, string | null>>) => void;
}

export function useUrlState(): UrlState {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const searchString = searchParams.toString();
  const [optimistic, setOptimistic] = useState<{ base: string; query: string } | null>(null);
  const effectiveString = optimistic !== null && optimistic.base === searchString ? optimistic.query : searchString;

  useEffect(() => {
    if (optimistic === null || optimistic.base !== searchString) return;
    router.replace(optimistic.query === '' ? pathname : `${pathname}?${optimistic.query}`, { scroll: false });
  }, [optimistic, pathname, router, searchString]);

  const get = useCallback((key: string): string | null => new URLSearchParams(effectiveString).get(key), [effectiveString]);

  const setParams = useCallback((changes: Readonly<Record<string, string | null>>): void => {
    setOptimistic((current) => {
      const base = current !== null && current.base === searchString ? current.query : searchString;
      const next = new URLSearchParams(base);
      for (const [key, value] of Object.entries(changes)) {
        if (value === null || value === '') next.delete(key);
        else next.set(key, value);
      }
      return { base: searchString, query: next.toString() };
    });
  }, [searchString]);

  const setParam = useCallback((key: string, value: string | null): void => {
    setParams({ [key]: value });
  }, [setParams]);

  return { get, setParam, setParams };
}
