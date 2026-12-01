'use client';

import Link from 'next/link';
import { FileText } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { useDraftScriptsQuery } from '@/lib/video-scripts-client';

export function ScriptsLinkButton() {
  const { t } = useI18n();
  const drafts = useDraftScriptsQuery();
  const count = drafts.data?.scripts.length ?? 0;
  return (
    <Button asChild variant="outline" className="bg-card text-primary hover:bg-sunken hover:text-primary">
      <Link href="/posts/scripts" data-testid="scripts-link">
        <FileText className="size-4" aria-hidden />
        {count > 0 ? t('scripts.entryCount', { count }) : t('scripts.entry')}
      </Link>
    </Button>
  );
}
