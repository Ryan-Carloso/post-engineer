'use client';

import Link from 'next/link';
import { usePersonaListQuery } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { DeferredLoading } from '@/components/ui/deferred-loading';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { useI18n } from '@/lib/i18n/provider';
import { PlusIcon, ProfileIcon } from '@/lib/ui';
import { AccountsSection } from '../accounts/accounts-section';
import { PersonasList } from './personas-sections';

export default function ChannelsPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-14">
      <section>
        <PageHeader
          title={t('nav.channels')}
          actions={<Button asChild variant="outline"><Link href="/persona"><PlusIcon />{t('personas.createNew')}</Link></Button>}
        />
        <div className="mt-8"><Personas /></div>
      </section>
      <AccountsSection />
    </div>
  );
}

function Personas() {
  const { t } = useI18n();
  const query = usePersonaListQuery();
  if (query.isError) {
    return (
      <EmptyState
        tone="error"
        titleAs="h2"
        title={t('personas.loadError')}
        description={t('personas.loadErrorHint')}
        action={(
          <Button type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>{t('personas.tryAgain')}</Button>
        )}
      />
    );
  }
  const personas = query.data;
  if (personas === undefined) return <DeferredLoading loading label={t('loading.page')} />;
  return (
    <>
      {personas.length === 0 ? (
        <EmptyState icon={ProfileIcon} titleAs="h2" title={t('personas.emptyTitle')} description={t('personas.emptyHint')} />
      ) : (
        <PersonasList personas={personas} />
      )}
    </>
  );
}
