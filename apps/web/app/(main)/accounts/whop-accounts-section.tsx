'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import PersonaAvatar from '@/components/persona-avatar';
import { Button } from '@/components/ui/button';
import { ModalShell } from '@/components/ui/modal-shell';
import SocialAccountsSection from '@/components/ui/social-accounts-section';
import { usePersonasQuery } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';
import { useWhopConfigured } from '@/lib/oauth-configured-context';
import { SpinnerIcon } from '@/lib/ui';

function WhopIcon(): ReactNode {
  return (
    <span role="img" aria-label="whop" className="inline-flex text-foreground">
      <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true">
        <path d="M2.5 4h3.6l2 10.2L11 5.6h2l2.9 8.6 2-10.2h3.6l-3.4 16h-3.4L12 12.4 9.3 20H5.9L2.5 4Z" />
      </svg>
    </span>
  );
}

function WhopPersonaPickerBody({ onClose }: { onClose: () => void }): ReactNode {
  const { t } = useI18n();
  const router = useRouter();
  const personasQuery = usePersonasQuery();
  const personas = personasQuery.data;

  if (personasQuery.isPending) {
    return (
      <p role="status" className="flex items-center gap-2 py-4 text-sm text-muted-text">
        <SpinnerIcon />
        {t('accounts.whopPickerLoading')}
      </p>
    );
  }
  if (personasQuery.isError) {
    return (
      <div className="grid gap-3 py-2">
        <p role="alert" className="text-sm text-destructive">{t('accounts.whopPickerError')}</p>
        <Button type="button" variant="outline" disabled={personasQuery.isFetching} onClick={() => void personasQuery.refetch()}>
          {t('accounts.tryAgain')}
        </Button>
      </div>
    );
  }
  if (personas === undefined || personas.length === 0) {
    return (
      <div className="grid gap-3 py-2">
        <p className="text-sm text-muted-text">{t('accounts.whopPickerEmpty')}</p>
        <Button asChild>
          <Link href="/personas">{t('accounts.whopPickerCreate')}</Link>
        </Button>
      </div>
    );
  }
  return personas.map((persona) => (
    <Button
      key={persona.id}
      type="button"
      variant="ghost"
      className="h-auto w-full justify-start gap-3 rounded-2xl border border-line bg-card p-3 text-left hover:border-muted-text hover:bg-card"
      onClick={() => {
        onClose();
        router.push(`/personas/${encodeURIComponent(persona.id)}?section=whop`);
      }}
    >
      <PersonaAvatar name={persona.name} avatarUrl={persona.avatarUrl} photoUrl={persona.photoUrl} size={36} />
      <span className="min-w-0 flex-1 truncate text-base font-semibold text-ink">{persona.name}</span>
      <ChevronRight aria-hidden className="size-5 shrink-0 text-muted-text" />
    </Button>
  ));
}

function WhopPersonaPicker({ onClose }: { onClose: () => void }): ReactNode {
  const { t } = useI18n();

  return (
    <ModalShell
      aria-labelledby="whop-picker-title"
      aria-describedby="whop-picker-hint"
      data-testid="whop-persona-picker"
      onEscapeClose={onClose}
      onBackdropClose={onClose}
      className="max-h-[90vh] max-w-md overflow-y-auto"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="whop-picker-title" className="text-lg font-bold text-ink">{t('accounts.whopPickerTitle')}</h2>
          <p id="whop-picker-hint" className="mt-2 text-sm leading-5 text-muted-text">{t('accounts.whopPickerHint')}</p>
        </div>
        <Button variant="ghost" type="button" aria-label={t('accounts.closeDialog')} onClick={onClose} className="rounded-md px-2 py-1 text-xl text-faint hover:bg-sunken hover:text-ink">×</Button>
      </div>
      <div className="mt-5 grid gap-2">
        <WhopPersonaPickerBody onClose={onClose} />
      </div>
    </ModalShell>
  );
}

export function WhopAccountsSection(): ReactNode {
  const { t } = useI18n();
  const configured = useWhopConfigured();
  const [open, setOpen] = useState(false);

  return (
    <SocialAccountsSection
      icon={<WhopIcon />}
      label={t('accounts.whopLabel')}
      description={t('accounts.whopDescription')}
      count={0}
      accounts={[]}
      isLoading={false}
      loadError={null}
      connectLabel={t('accounts.whopConnect')}
      connectError={null}
      connectDisabled={false}
      unavailableMessage={configured ? null : t('accounts.notConfigured')}
      loadingLabel={t('accounts.loading')}
      retryLabel={t('accounts.tryAgain')}
      onConnect={() => setOpen(true)}
      onRetry={() => setOpen(false)}
      dialog={open ? <WhopPersonaPicker onClose={() => setOpen(false)} /> : null}
    />
  );
}
