'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/lib/i18n/provider';
import { useWhopConfigured } from '@/lib/oauth-configured-context';
import { INPUT_CLASS } from '@/lib/ui';

interface WhopStatus {
  connected: boolean;
  businessId?: string;
  businessName?: string | null;
  status?: string;
  pickedVariantId?: string | null;
}

interface WhopSales {
  byCurrency?: Array<{ currency: string; gross: string; newSales: number; renewals: number }>;
}

async function whopFetch(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(path, { ...init, signal: AbortSignal.timeout(15_000) });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new Error('whop request failed');
  return payload;
}

export function PersonaWhopSection({ personaId }: { personaId?: string }) {
  const { t } = useI18n();
  const configured = useWhopConfigured();
  const [businessId, setBusinessId] = useState('');
  const [variantId, setVariantId] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<WhopStatus | null>(null);
  const [sales, setSales] = useState<WhopSales | null>(null);

  const reload = useCallback(async () => {
    if (personaId === undefined) return;
    const next = (await whopFetch(`/api/whop/status?personaId=${personaId}`)) as unknown as WhopStatus;
    setStatus(next);
    if (next.connected) {
      setSales((await whopFetch(`/api/whop/sales?personaId=${personaId}&days=30`)) as unknown as WhopSales);
    } else {
      setSales(null);
    }
  }, [personaId]);

  useEffect(() => {
    if (personaId === undefined) return;
    let cancelled = false;
    void whopFetch(`/api/whop/status?personaId=${personaId}`)
      .then(async (payload) => {
        const next = payload as unknown as WhopStatus;
        if (!cancelled) setStatus(next);
        if (next.connected) {
          const salesPayload = await whopFetch(`/api/whop/sales?personaId=${personaId}&days=30`);
          if (!cancelled) setSales(salesPayload as unknown as WhopSales);
        } else if (!cancelled) {
          setSales(null);
        }
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [personaId]);

  if (personaId === undefined) return null;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(false);
    try {
      await action();
      await reload();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const connect = () => {
    const popup = window.open('', 'whop-oauth', 'width=560,height=720');
    return run(async () => {
      try {
        const payload = await whopFetch('/api/whop/connect', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ personaId, businessId: businessId.trim() }),
        });
        const authorizeUrl = payload.authorizeUrl;
        if (typeof authorizeUrl !== 'string') throw new Error('missing authorize url');
        if (popup) popup.location.href = authorizeUrl;
        else window.open(authorizeUrl, 'whop-oauth', 'width=560,height=720');
      } catch (connectError) {
        popup?.close();
        throw connectError;
      }
    });
  };

  return (
    <Card as="section" className="space-y-4">
      <div>
        <h2 className="text-base font-semibold">{t('persona.whopTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('persona.whopHint')}</p>
      </div>
      {error ? <p className="text-sm text-destructive">{t('persona.whopError')}</p> : null}
      {!configured && !status?.connected ? (
        <p data-testid="whop-not-configured" className="text-sm text-muted-foreground">{t('accounts.notConfigured')}</p>
      ) : null}
      {status?.connected ? (
        <div className="space-y-3">
          <p className="text-sm">
            {t('persona.whopConnected', { business: status.businessName ?? status.businessId ?? 'Whop' })}
          </p>
          {status.status === 'needs_reconnect' ? (
            <p className="text-sm text-destructive">{t('persona.whopNeedsReconnect')}</p>
          ) : null}
          {status.pickedVariantId ? (
            <p className="text-sm">{t('persona.whopPickedVariant', { variant: status.pickedVariantId })}</p>
          ) : null}
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-sm">
              {t('persona.whopVariantId')}
              <input
                className={INPUT_CLASS}
                value={variantId}
                onChange={(event) => setVariantId(event.target.value)}
                placeholder="plan_..."
              />
            </label>
            <Button
              type="button"
              disabled={busy || variantId.trim() === ''}
              onClick={() =>
                void run(async () => {
                  await whopFetch('/api/whop/pick-variant', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ personaId, variantId: variantId.trim() }),
                  });
                })
              }
            >
              {t('persona.whopPickVariant')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await whopFetch('/api/whop/disconnect', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ personaId }),
                  });
                })
              }
            >
              {t('persona.whopDisconnect')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t('persona.whopDisconnectHint')}</p>
          <div>
            <h3 className="text-sm font-medium">{t('persona.whopRevenue')}</h3>
            {Array.isArray(sales?.byCurrency) && sales.byCurrency.length > 0 ? (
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
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-sm">
            {t('persona.whopBusinessId')}
            <input
              className={INPUT_CLASS}
              disabled={!configured}
              value={businessId}
              onChange={(event) => setBusinessId(event.target.value)}
              placeholder="biz_..."
            />
          </label>
          <Button type="button" disabled={!configured || busy || businessId.trim() === ''} onClick={() => void connect()}>
            {t('persona.whopConnect')}
          </Button>
        </div>
      )}
    </Card>
  );
}
