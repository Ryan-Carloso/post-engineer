'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { PublishedSuccess } from './published-success';

export const DetailHeader = ({
  title,
  canEdit,
  statusLabel,
  statusStyle,
  statusDetail = null,
  celebrating = false,
}: {
  title: string;
  canEdit: boolean;
  statusLabel: string;
  statusStyle: string;
  statusDetail?: string | null;
  celebrating?: boolean;
}) => {
  const { t } = useI18n();
  const handleEdit = (): void => {
    document.dispatchEvent(new CustomEvent('post:edit-request'));
  };
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Link
          href="/posts"
          aria-label={t('posts.back')}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-input bg-card text-primary hover:bg-background"
        >
          <ArrowLeft className="size-4" />
        </Link>
        <div className="min-w-0">
          <h1 className="text-xl leading-tight font-semibold tracking-tight text-ink sm:text-2xl">{title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="relative inline-flex">
              <Badge variant="outline" className={`border-transparent font-bold ${statusStyle}`}>
                {statusLabel}
              </Badge>
              {celebrating && <PublishedSuccess />}
            </span>
            {statusDetail !== null && <span className="text-sm text-muted-foreground">{statusDetail}</span>}
          </div>
        </div>
      </div>
      {canEdit && (
        <Button type="button" size="sm" variant="outline" data-testid="detail-header-edit" onClick={handleEdit}>
          {t('posts.editShort')}
        </Button>
      )}
    </div>
  );
};
