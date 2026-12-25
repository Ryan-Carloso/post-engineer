'use client';

import { usePersonaListQuery } from '@/lib/api';
import { DeferredLoading } from '@/components/ui/deferred-loading';
import { PageHeader } from '@/components/ui/page-header';
import { useI18n } from '@/lib/i18n/provider';
import { PlusIcon, ProfileIcon } from '@/lib/ui';
import { EmptyState } from '@/components/ui/empty-state';
import { PersonasList } from './personas-sections';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function PersonasPage() {
  const { t } = useI18n();
  const personasQuery = usePersonaListQuery();

  if (personasQuery.isError) {
    return (
      <EmptyState
        tone="error"
        titleAs="h1"
        title={t('personas.loadError')}
        description={t('personas.loadErrorHint')}
        action={(
          <Button variant="ghost"
            type="button"
            disabled={personasQuery.isFetching}
            onClick={() => void personasQuery.refetch()}
            className="inline-flex items-center justify-center rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-on-ink disabled:opacity-60"
          >
            {t('personas.tryAgain')}
          </Button>
        )}
      />
    );
  }

  const loading = personasQuery.isPending || personasQuery.isLoading || personasQuery.data === undefined;
  const personas = personasQuery.data ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('personas.title')}
        actions={personas.length === 0 ? undefined : (
          <Button asChild size="sm">
            <Link href="/persona">
              <PlusIcon />
              {t('personas.createNew')}
            </Link>
          </Button>
        )}
      />
      <DeferredLoading loading={loading} label={t('loading.page')}>
        {personas.length === 0 ? (
          <EmptyState
            icon={ProfileIcon}
            titleAs="h2"
            title={t('personas.emptyTitle')}
            description={t('personas.emptyHint')}
            action={(
              <Link
                href="/persona"
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-on-ink shadow-sm transition-all hover:bg-accent-hover hover:shadow-md [&_svg]:size-4"
              >
                <PlusIcon />
                {t('personas.createFirst')}
              </Link>
            )}
          />
        ) : (
          <PersonasList personas={personas} />
        )}
      </DeferredLoading>
    </div>
  );
}
