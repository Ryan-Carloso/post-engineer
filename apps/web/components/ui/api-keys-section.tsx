'use client';

import { useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import {
  useApiKeysQuery,
  useCreateApiKeyMutation,
  usePersonasQuery,
  useRevokeApiKeyMutation,
  useUpdateApiKeyMutation,
} from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';
import { InlineFieldError } from '@/components/ui/form-field';
import ApiKeyCreatedCard from '@/components/ui/api-key-created-card';
import ApiKeyPermissionsForm from '@/components/ui/api-key-permissions-form';
import ApiKeysTable from '@/components/ui/api-keys-table';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { KeyIcon } from '@/lib/ui';
import { SectionHeader } from '@/components/ui/section-header';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadingCenter } from '@/components/ui/loading-center';
import { Card } from '@/components/ui/card';
import { PanelDescription, PanelHeader, PanelTitle } from '@/components/ui/panel';

export default function ApiKeysSection({ onKeyCreated }: { onKeyCreated?: () => void }): ReactNode {
  const { t } = useI18n();
  const query = useApiKeysQuery();
  const personasQuery = usePersonasQuery();
  const createMutation = useCreateApiKeyMutation();
  const revokeMutation = useRevokeApiKeyMutation();
  const updateMutation = useUpdateApiKeyMutation();
  const [created, setCreated] = useState<{ name: string; key: string } | null>(null);
  const [dialog, setDialog] = useState<'create' | string | null>(null);

  const keys = query.data ?? [];
  let countLabel: string | null = `(${keys.length})`;
  if (query.isLoading) countLabel = '(…)';
  else if (query.isError) countLabel = null;
  const personas = personasQuery.data ?? [];
  const editing = typeof dialog === 'string' && dialog !== 'create' ? keys.find((key) => key.id === dialog && !key.revokedAt) ?? null : null;

  const close = (): void => {
    createMutation.reset();
    updateMutation.reset();
    setDialog(null);
  };

  return (
    <Card as="section" variant="clipped" padding="none">
      <div className="flex min-w-0 items-center gap-3.5 p-4 lg:p-6">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-hairline bg-card shadow-[0_4px_12px_rgba(16,23,40,0.06)]">
          <KeyIcon />
        </span>
        <SectionHeader
          size="lg"
          title={t('apiKeys.title')}
          description={t('apiKeys.subtitle')}
          className="min-w-0"
        />
      </div>
      <div className="p-4 pt-0 lg:p-6 lg:pt-0">
        {created === null ? (
          <Button
            type="button"
            data-testid="open-create-api-key"
            onClick={() => setDialog('create')}
            className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-on-ink"
          >
            {t('apiKeys.openCreate')}
          </Button>
        ) : null}
        <Dialog open={created !== null} onOpenChange={(open) => { if (!open) setCreated(null); }}>
          <DialogContent className="max-w-lg border-line bg-card text-ink">
            {created ? (
              <ApiKeyCreatedCard
                name={created.name}
                secret={created.key}
                onDone={() => setCreated(null)}
                onCreateAnother={() => {
                  setCreated(null);
                  createMutation.reset();
                  setDialog('create');
                }}
              />
            ) : null}
          </DialogContent>
        </Dialog>
        <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open) close(); }}>
          <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto border-line bg-card text-ink">
            <PanelHeader>
              <PanelTitle>{t(editing ? 'apiKeys.editTitle' : 'apiKeys.createTitle')}</PanelTitle>
              <PanelDescription>{t(editing ? 'apiKeys.editSubtitle' : 'apiKeys.createSubtitle')}</PanelDescription>
            </PanelHeader>
            <ApiKeyPermissionsForm
              key={editing?.id ?? 'create'}
              mode={editing ? 'edit' : 'create'}
              personas={personas}
              personasLoading={personasQuery.isPending}
              personasLoadFailed={personasQuery.isError}
              initialName={editing?.name ?? ''}
              initialPersonaIds={editing ? editing.personaIds : []}
              pending={editing ? updateMutation.isPending : createMutation.isPending}
              failed={editing ? updateMutation.isError : createMutation.isError}
              onCancel={close}
              onSubmit={(values) => {
                if (editing) {
                  updateMutation.mutate({ id: editing.id, ...values }, { onSuccess: close });
                  return;
                }
                createMutation.mutate(values, {
                  onSuccess: (result) => {
                    setCreated({ name: result.name, key: result.key });
                    setDialog(null);
                    onKeyCreated?.();
                  },
                });
              }}
            />
          </DialogContent>
        </Dialog>
        <details data-testid="manage-keys" className="group mt-6">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl text-sm font-bold text-ink focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none [&::-webkit-details-marker]:hidden">
            <span>
              {t('apiKeys.manageTitle')}
              {countLabel === null ? null : <span className="font-medium text-faint"> {countLabel}</span>}
            </span>
            <span aria-hidden="true" className="shrink-0 text-muted-text transition-transform group-open:rotate-180">▾</span>
          </summary>
          <div className="mt-4">
            {revokeMutation.isError ? (
              <InlineFieldError className="mt-0 mb-3" data-testid="revoke-api-key-error" message={t('apiKeys.revokeError')} />
            ) : null}
            <ApiKeysListBody
              loading={query.isLoading}
              failed={query.isError}
              keys={keys}
              personas={personas}
              busy={revokeMutation.isPending || updateMutation.isPending}
              onRetry={() => {
                void query.refetch();
              }}
              onEdit={(id) => {
                updateMutation.reset();
                setDialog(id);
              }}
              onRevoke={(id) => {
                if (!window.confirm(t('apiKeys.revokeConfirm'))) return;
                if (dialog === id) setDialog(null);
                revokeMutation.mutate(id);
              }}
            />
          </div>
        </details>
      </div>
    </Card>
  );
}

type ApiKeysTableProps = ComponentProps<typeof ApiKeysTable>;

function ApiKeysListBody(props: {
  loading: boolean;
  failed: boolean;
  keys: ApiKeysTableProps['keys'];
  personas: ApiKeysTableProps['personas'];
  busy: boolean;
  onRetry: () => void;
  onEdit: (id: string) => void;
  onRevoke: (id: string) => void;
}): ReactNode {
  const { t } = useI18n();
  if (props.loading) {
    return <LoadingCenter className="py-6 text-faint" />;
  }
  if (props.failed) {
    return (
      <EmptyState
        tone="error"
        description={t('apiKeys.loadError')}
        action={(
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="api-keys-retry"
            onClick={props.onRetry}
          >
            {t('apiKeys.retry')}
          </Button>
        )}
      />
    );
  }
  if (props.keys.length === 0) {
    return (
      <EmptyState
        testId="api-keys-empty-state"
        title={t('apiKeys.emptyTitle')}
        description={t('apiKeys.emptyDesc')}
      />
    );
  }
  return (
    <ApiKeysTable
      keys={props.keys}
      personas={props.personas}
      busy={props.busy}
      onEdit={props.onEdit}
      onRevoke={props.onRevoke}
    />
  );
}
