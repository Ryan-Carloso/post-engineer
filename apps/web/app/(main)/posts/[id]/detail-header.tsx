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
  const initials = title.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-center gap-3">
        <Link
          href="/posts"
          aria-label={t('posts.back')}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-input bg-card text-primary hover:bg-background"
        >
          <ArrowLeft className="size-4" />
        </Link>
        <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-full bg-violet-600 text-sm font-bold text-white">
          {initials}
        </span>
        <div>
          <h1 className="text-xl font-bold tracking-[-0.02em] text-primary">{title}</h1>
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
        <Button type="button" size="sm" variant="secondary" className="rounded-full bg-white/10 px-5 text-primary hover:bg-white/15" data-testid="detail-header-edit" onClick={handleEdit}>
          {t('posts.editShort')}
        </Button>
      )}
    </div>
  );
};
