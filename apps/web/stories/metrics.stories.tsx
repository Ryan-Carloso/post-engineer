import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';

import { PromptViewsPlot } from '@/app/(main)/metrics/experiments-dot-plot';
import { AccountCard as ExperimentsAccountCard, PromptRow } from '@/app/(main)/metrics/experiments-view';
import { MetricsViewToggle } from '@/app/(main)/metrics/metrics-charts';
import { ActiveFilterChips } from '@/app/(main)/metrics/metrics-filters';
import { LiveCountList } from '@/app/(main)/metrics/live-count-list';
import { ReconnectBanner } from '@/app/(main)/metrics/metrics-performance';
import { MetricsRow } from '@/app/(main)/metrics/metrics-row';
import { ChartState, TruncatedCaption } from '@/app/(main)/metrics/metrics-charts-shared';
import { EmptyState } from '@/components/ui/empty-state';
import { AlertIcon, ChartIcon } from '@/lib/ui';
import { RetentionDropNote } from '@/app/(main)/metrics/retention-drop-note';
import { Button } from '@/components/ui/button';
import type { LiveCountView, MetricsRowView } from '@/lib/metrics/metrics-query';

const meta = {
  title: 'Pages/Metrics',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

type PanelArgs = { tone: 'error' | 'default'; message: string };
export const StatePanel: StoryObj<PanelArgs> = {
  name: 'EmptyState (metrics)',
  args: { tone: 'default', message: 'Ainda não há métricas para este período.' },
  argTypes: {
    tone: { control: 'select', options: ['error', 'default'] },
    message: { control: 'text' },
  },
  render: ({ tone, message }) => (
    <EmptyState tone={tone} icon={tone === 'error' ? AlertIcon : ChartIcon} description={message} action={tone === 'error' ? <Button size="sm">Tentar de novo</Button> : undefined} />
  ),
};

export const Reconnect: StoryObj = {
  name: 'ReconnectBanner',
  render: () => <ReconnectBanner />,
};

type DropArgs = { hasDrop: boolean };
export const DropNote: StoryObj<DropArgs> = {
  name: 'RetentionDropNote',
  args: { hasDrop: true },
  argTypes: { hasDrop: { control: 'boolean' } },
  render: ({ hasDrop }) => (
    <RetentionDropNote
      drop={hasDrop ? { atRatio: 0.42, atSeconds: 95, fromWatch: 0.68, toWatch: 0.41, phase: 'middle' } : null}
    />
  ),
};

function ViewToggleDemo() {
  const [value, setValue] = useState<'chart' | 'list'>('chart');
  return <MetricsViewToggle value={value} onChange={setValue} />;
}

export const ViewToggle: StoryObj = {
  name: 'MetricsViewToggle',
  render: () => <ViewToggleDemo />,
};

const LIVE: LiveCountView[] = [
  {
    postId: 'p1', personaId: null, provider: 'youtube', accountId: 'UC1', externalId: 'v1',
    publishedAt: '2026-12-01T12:00:00.000Z', views: 300, likes: 3, comments: 1, saves: null,
    fetchedAt: '2026-12-04T12:00:00.000Z', viewsPerDay: 100,
  },
  {
    postId: 'p2', personaId: null, provider: 'instagram', accountId: 'ig1', externalId: 'v2',
    publishedAt: '2026-12-02T12:00:00.000Z', views: 120, likes: 9, comments: 2, saves: 4,
    fetchedAt: null, viewsPerDay: null,
  },
];

export const LiveCard: StoryObj = {
  name: 'LiveCountList',
  render: () => (
    <div style={{ maxWidth: 560 }}>
      <LiveCountList
        live={LIVE}
        label={(entry) => (entry.accountId === 'UC1' ? 'YouTube · Chan One' : 'Instagram · @conta')}
        formatNumber={(value) => value.toLocaleString('pt-BR')}
        formatDate={(iso) => iso.slice(0, 10)}
        unreadLabel="Unread"
        readLabel={(date) => `Read ${date}`}
        perDayLabel={(count) => `${count}/day`}
        missingViewsLabel="Not reported"
      />
    </div>
  ),
};

const ROW: MetricsRowView = {
  postId: 'post-1', personaId: '11111111-2222-4333-8444-555555555555', provider: 'youtube', accountId: 'UC1', externalId: 'v1',
  publishedAt: '2026-10-21T12:00:00.000Z', views: 100, likes: 10, comments: 3, saves: 1, collectedAt: '2026-10-21T12:00:00.000Z',
  analyticsViews: null, engagedViews: null, stayedToWatchPct: null, averageViewDurationSeconds: null,
  averageViewPercentage: null, contentType: null, analyticsStatus: null, provisional: false, ageHours: null,
};

export const Row: StoryObj = {
  name: 'MetricsRow',
  render: () => (
    <ul style={{ maxWidth: 640 }}>
      <MetricsRow
        row={ROW}
        title="myth"
        subtitle="Alpha · Chan One"
        formatNumber={(value) => value.toLocaleString('pt-BR')}
        formatDate={() => '21 de out. de 2026'}
        note="Sem nota"
      />
    </ul>
  ),
};

const PROMPT = {
  versionId: 'v1', slug: 'myth', title: 'Myth', version: 2, source: 'official' as const,
  videos: 4, views: [120, 340, 210, 980], medianViews: 275, lift: 0.5, pValue: 0.03,
  label: 'indicative' as const, direction: 'above' as const,
  publishFailures: { failed: 0, attempted: 4 },
};

export const PromptRowStory: StoryObj = {
  name: 'PromptRow (experiments)',
  render: () => (
    <ul style={{ maxWidth: 640 }}>
      <PromptRow prompt={PROMPT} baselineViews={200} formatNumber={(value) => String(value)} />
    </ul>
  ),
};

export const ExperimentsAccount: StoryObj = {
  name: 'ExperimentsAccountCard',
  render: () => (
    <div style={{ maxWidth: 640 }}>
      <ExperimentsAccountCard
        account={{ provider: 'youtube', accountId: 'UC1', videos: 4, baselineViews: 200, prompts: [PROMPT] }}
        accountLabel="Chan One"
        formatNumber={(value) => String(value)}
      />
    </div>
  ),
};

export const DotPlot: StoryObj = {
  name: 'PromptViewsPlot',
  render: () => (
    <PromptViewsPlot views={[120, 340, 210, 980]} medianViews={275} baselineViews={200} label="Visualizações por vídeo" medianLabel="Mediana" baselineLabel="Base" />
  ),
};

export const FilterChips: StoryObj = {
  name: 'ActiveFilterChips',
  render: () => (
    <ActiveFilterChips
      filters={[{ key: 'provider', label: 'YouTube' }]}
      onRemove={() => undefined}
      onClearAll={() => undefined}
    />
  ),
};

export const ChartStates: StoryObj = {
  name: 'ChartState + TruncatedCaption',
  render: () => (
    <div className="space-y-4" style={{ maxWidth: 560 }}>
      <ChartState isLoading={false} isError={false} isEmpty onRetry={() => undefined}>
        <p className="text-sm text-muted-text">conteúdo</p>
      </ChartState>
      <TruncatedCaption truncated limit={50} />
    </div>
  ),
};
