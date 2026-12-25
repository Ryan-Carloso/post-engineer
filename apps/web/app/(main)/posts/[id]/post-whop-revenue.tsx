'use client';

import { useEffect, useState } from 'react';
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
    <section aria-label={t('persona.whopTitle')} className="space-y-2">
      <h2 className="text-base font-semibold">{t('persona.whopRevenue')}</h2>
      {Array.isArray(sales.byCurrency) && sales.byCurrency.length > 0 ? (
        <ul className="text-sm">
          {sales.byCurrency.map((row) => (
            <li key={row.currency}>
              <span>{row.gross} {row.currency.toUpperCase()}</span> <span>{row.newSales} new</span> <span>{row.renewals} renewals</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t('persona.whopNoSales')}</p>
      )}
    </section>
  );
}
