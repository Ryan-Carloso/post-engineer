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
import ApiKeyCreatedCard from '@/components/ui/api-key-created-card';
import ApiKeyPermissionsForm from '@/components/ui/api-key-permissions-form';
import ApiKeysTable from '@/components/ui/api-keys-table';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { KeyIcon, SpinnerIcon } from '@/lib/ui';
import { SectionHeader } from '@/components/ui/section-header';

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
  const personas = personasQuery.data ?? [];
  const editing = typeof dialog === 'string' && dialog !== 'create' ? keys.find((key) => key.id === dialog && !key.revokedAt) ?? null : null;

  const close = (): void => {
    createMutation.reset();
    updateMutation.reset();
    setDialog(null);
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-card shadow-[0_1px_2px_rgba(16,23,40,0.02)]">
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
            <DialogHeader>
              <DialogTitle>{t(editing ? 'apiKeys.editTitle' : 'apiKeys.createTitle')}</DialogTitle>
              <DialogDescription>{t(editing ? 'apiKeys.editSubtitle' : 'apiKeys.createSubtitle')}</DialogDescription>
            </DialogHeader>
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
              {t('apiKeys.manageTitle')} <span className="font-medium text-faint">({keys.length})</span>
            </span>
            <span aria-hidden="true" className="shrink-0 text-muted-text transition-transform group-open:rotate-180">▾</span>
          </summary>
          <div className="mt-4">
            {revokeMutation.isError ? (
              <p role="alert" data-testid="revoke-api-key-error" className="mb-3 text-sm text-destructive">{t('apiKeys.revokeError')}</p>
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
    </section>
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
    return <div className="flex justify-center py-6 text-faint"><SpinnerIcon /></div>;
  }
  if (props.failed) {
    return (
      <div className="py-4">
        <p role="alert" className="text-sm text-destructive">{t('apiKeys.loadError')}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="mt-3"
          data-testid="api-keys-retry"
          onClick={props.onRetry}
        >
          {t('apiKeys.retry')}
        </Button>
      </div>
    );
  }
  if (props.keys.length === 0) {
    return (
      <div data-testid="api-keys-empty-state" className="rounded-xl border border-dashed border-line px-6 py-8 text-center">
        <p className="text-sm font-bold text-ink">{t('apiKeys.emptyTitle')}</p>
        <p className="mt-1 text-sm text-muted-text">{t('apiKeys.emptyDesc')}</p>
      </div>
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
