'use client';

import { useEffect, useState } from 'react';
import { DetailGroup } from '@/components/ui/detail-page';
import { useI18n } from '@/lib/i18n/provider';

interface PostSales {
  byCurrency?: Array<{ currency: string; gross: string; newSales: number; renewals: number }>;
}

export function PostWhopRevenue({ personaId, postId }: { personaId: string | null; postId: string }) {
  const { t } = useI18n();
  const [loaded, setLoaded] = useState<{ key: string; sales: PostSales | null } | null>(null);
  const salesKey = (personaId === null ? '' : personaId) + ':' + postId;
  const sales = loaded !== null && loaded.key === salesKey ? loaded.sales : null;

  useEffect(() => {
    if (personaId === null) return;
    let cancelled = false;
    void fetch(`/api/whop/sales?personaId=${encodeURIComponent(personaId)}&postId=${encodeURIComponent(postId)}&days=30`, {
      signal: AbortSignal.timeout(15_000),
    })
      .then(async (response) => (response.ok ? ((await response.json()) as PostSales) : null))
      .then((payload) => {
        if (!cancelled) setLoaded({ key: salesKey, sales: payload });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ key: salesKey, sales: null });
      });
    return () => {
      cancelled = true;
    };
  }, [personaId, postId, salesKey]);

  if (personaId === null || sales === null) return null;
  return (
    <DetailGroup label={t('persona.whopRevenue')}>
      {Array.isArray(sales.byCurrency) && sales.byCurrency.length > 0 ? (
        <ul className="space-y-2">
          {sales.byCurrency.map((row) => (
            <li key={row.currency} className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-sm font-semibold text-ink tabular-nums">{row.gross} {row.currency.toUpperCase()}</span>
              <span className="text-xs text-muted-text">{t('persona.whopSalesCount', { sales: row.newSales, renewals: row.renewals })}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-text">{t('persona.whopNoSales')}</p>
      )}
    </DetailGroup>
  );
}
