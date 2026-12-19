'use client';

import { DeferredLoading } from '@/components/ui/deferred-loading';
import { useI18n } from '@/lib/i18n/provider';

export function RouteLoading(): React.JSX.Element {
  const { t } = useI18n();
  return <DeferredLoading loading label={t('loading.page')} />;
}
