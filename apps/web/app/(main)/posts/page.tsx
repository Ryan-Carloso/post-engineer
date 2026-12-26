'use client';

import { CalendarDays, List } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { useUrlState } from '@/hooks/use-url-state';
import { PageHeader } from '@/components/ui/page-header';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CalendarView } from './calendar-view';
import { HomeFeed } from './home-feed';

export default function PostsPage() {
  const { t } = useI18n();
  const url = useUrlState();
  const view = url.get('view') === 'calendar' ? 'calendar' : 'feed';

  const toggle = (
    <Tabs value={view} onValueChange={(next) => url.setParam('view', next === 'calendar' ? next : null)}>
      <TabsList aria-label={t('home.viewLabel')}>
        <TabsTrigger value="feed" aria-label={t('home.viewFeed')}><List aria-hidden className="size-4" /></TabsTrigger>
        <TabsTrigger value="calendar" aria-label={t('home.viewCalendar')}><CalendarDays aria-hidden className="size-4" /></TabsTrigger>
      </TabsList>
    </Tabs>
  );

  if (view === 'feed') return <HomeFeed toggle={toggle} />;
  return (
    <div>
      <PageHeader title={t('home.viewCalendar')} actions={toggle} />
      <CalendarView />
    </div>
  );
}
