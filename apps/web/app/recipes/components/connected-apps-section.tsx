'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import ConfirmDialog from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { InlineFieldError } from '@/components/ui/form-field';
import { SectionHeader } from '@/components/ui/section-header';
import { useConnectedAppsQuery, useDisconnectAppMutation, type ConnectedApp } from '@/lib/connected-apps-client';
import { useI18n } from '@/lib/i18n/provider';

function ConnectedAppRow({
  app,
  busy,
  onDisconnect,
}: {
  app: ConnectedApp;
  busy: boolean;
  onDisconnect: () => void;
}): ReactNode {
  const { t, locale } = useI18n();
  return (
    <li className="flex items-center justify-between gap-3 p-4">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-ink">{app.name}</p>
        {app.hosts.length > 0 ? (
          <p className="mt-0.5 text-xs break-all text-muted-text">{app.hosts.join(', ')}</p>
        ) : null}
        <p className="mt-0.5 text-xs text-muted-text">
          {t('connectedApps.lastAccess', { date: new Date(app.lastAccessAt).toLocaleDateString(locale) })}
        </p>
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={t('connectedApps.disconnectAria', { name: app.name })}
        disabled={busy}
        onClick={onDisconnect}
      >
        {t('connectedApps.disconnect')}
      </Button>
    </li>
  );
}

export default function ConnectedAppsSection(): ReactNode {
  const { t } = useI18n();
  const query = useConnectedAppsQuery();
  const disconnect = useDisconnectAppMutation();
  const [confirming, setConfirming] = useState<ConnectedApp | null>(null);

  if (query.isPending || (query.isSuccess && query.data.length === 0)) return null;

  return (
    <section aria-labelledby="connected-apps-title" data-testid="connected-apps" className="flex flex-col gap-4">
      <SectionHeader size="lg" title={t('connectedApps.title')} titleId="connected-apps-title" description={t('connectedApps.hint')} />
      {query.isError ? (
        <EmptyState
          tone="error"
          description={t('connectedApps.loadError')}
          action={(
            <Button type="button" size="sm" variant="outline" onClick={() => { void query.refetch(); }}>
              {t('connectedApps.retry')}
            </Button>
          )}
        />
      ) : (
        <Card variant="clipped" padding="none">
          {disconnect.isError ? (
            <InlineFieldError className="mt-0 px-4 pt-4" data-testid="disconnect-app-error" message={t('connectedApps.disconnectError')} />
          ) : null}
          <ul className="divide-y divide-hairline">
            {query.data.map((app) => (
              <ConnectedAppRow
                key={app.clientId}
                app={app}
                busy={disconnect.isPending}
                onDisconnect={() => {
                  disconnect.reset();
                  setConfirming(app);
                }}
              />
            ))}
          </ul>
        </Card>
      )}
      {confirming === null ? null : (
        <ConfirmDialog
          open
          tone="destructive"
          title={t('connectedApps.confirmTitle', { name: confirming.name })}
          body={t('connectedApps.confirmBody')}
          detail={confirming.hosts.length > 0 ? confirming.hosts.join(', ') : undefined}
          cancelLabel={t('connectedApps.cancel')}
          confirmLabel={t('connectedApps.disconnect')}
          pending={disconnect.isPending}
          onClose={() => setConfirming(null)}
          onConfirm={() => disconnect.mutate(confirming.clientId, { onSettled: () => setConfirming(null) })}
        />
      )}
    </section>
  );
}
