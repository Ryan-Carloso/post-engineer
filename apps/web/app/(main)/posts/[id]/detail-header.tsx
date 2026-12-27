'use client';

import type { ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DetailPageHeader } from '@/components/ui/detail-page';
import { useI18n } from '@/lib/i18n/provider';
import { PublishedSuccess } from './published-success';

export const DetailHeader = ({
  title,
  canEdit,
  statusLabel,
  statusStyle,
  date = null,
  persona,
  celebrating = false,
}: {
  title: string;
  canEdit: boolean;
  statusLabel: string;
  statusStyle: string;
  date?: string | null;
  persona: ReactNode;
  celebrating?: boolean;
}) => {
  const { t } = useI18n();
  const handleEdit = (): void => {
    document.dispatchEvent(new CustomEvent('post:edit-request'));
  };
  return (
    <DetailPageHeader
      backHref="/posts"
      backLabel={t('posts.back')}
      title={title}
      meta={(
        <>
          <span className="relative inline-flex">
            <Badge variant="outline" className={`border-transparent font-bold ${statusStyle}`}>
              {statusLabel}
            </Badge>
            {celebrating && <PublishedSuccess />}
          </span>
          {date !== null && <span>{date}</span>}
          <span>{persona}</span>
        </>
      )}
      actions={canEdit ? (
        <Button type="button" variant="outline" className="h-9 min-h-0 px-3" data-testid="detail-header-edit" onClick={handleEdit}>
          <Pencil aria-hidden />
          {t('posts.editShort')}
        </Button>
      ) : undefined}
    />
  );
};
