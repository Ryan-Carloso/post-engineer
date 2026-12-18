import type { Meta, StoryObj } from '@storybook/react-vite';

import { DetailHeader } from '@/app/(main)/posts/[id]/detail-header';
import { DetailNotFound } from '@/app/(main)/posts/[id]/detail-not-found';
import { MediaUnavailable } from '@/app/(main)/posts/[id]/media-unavailable';
import { PostIdSection } from '@/app/(main)/posts/[id]/post-id-section';
import { PublishedSuccess } from '@/app/(main)/posts/[id]/published-success';
import { CalendarLegend } from '@/app/(main)/posts/calendar-legend';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { NearDuplicateNote } from '@/app/(main)/posts/new/near-duplicate-note';
import { PublishAccountNotices } from '@/app/(main)/posts/publish-user-notice';
import { BackToPosts } from '@/app/(main)/posts/scripts/back-to-posts';

const meta = {
  title: 'Pages/Posts',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

type DetailHeaderArgs = {
  title: string;
  canEdit: boolean;
  statusLabel: string;
  statusStyle: string;
  celebrating: boolean;
};
export const DetailHeaderStory: StoryObj<DetailHeaderArgs> = {
  name: 'DetailHeader',
  args: { title: 'Vídeo da manhã', canEdit: true, statusLabel: 'Agendado', statusStyle: 'bg-success-soft text-success', celebrating: false },
  argTypes: {
    title: { control: 'text' },
    canEdit: { control: 'boolean' },
    statusLabel: { control: 'text' },
    statusStyle: { control: 'text' },
    celebrating: { control: 'boolean' },
  },
  render: (args) => (
    <DetailHeader
      title={args.title}
      canEdit={args.canEdit}
      statusLabel={args.statusLabel}
      statusStyle={args.statusStyle}
      celebrating={args.celebrating}
    />
  ),
};

export const PublishedSuccessStory: StoryObj = {
  name: 'PublishedSuccess',
  render: () => (
    <span className="relative inline-flex px-3 py-1 text-sm font-semibold text-success">
      Publicado
      <PublishedSuccess />
    </span>
  ),
};

type NotFoundArgs = { message: string; detail: string };
export const DetailNotFoundStory: StoryObj<NotFoundArgs> = {
  name: 'DetailNotFound',
  args: { message: '', detail: '' },
  argTypes: { message: { control: 'text' }, detail: { control: 'text' } },
  render: ({ message, detail }) => (
    <DetailNotFound
      message={message === '' ? undefined : message}
      detail={detail === '' ? undefined : detail}
      onRetry={() => undefined}
    />
  ),
};

export const PostIdSectionStory: StoryObj = {
  name: 'PostIdSection',
  render: () => <PostIdSection postId="550e8400-e29b-41d4-a716-446655440000" />,
};

export const BackToPostsStory: StoryObj = {
  name: 'BackToPosts (scripts)',
  render: () => <BackToPosts label="Voltar para posts" />,
};

export const CalendarLegendStory: StoryObj = {
  name: 'CalendarLegend',
  render: () => <CalendarLegend />,
};

export const CalendarLoadErrorStory: StoryObj = {
  name: 'EmptyState error (calendar)',
  render: () => (
    <EmptyState
      tone="error"
      icon={TriangleAlert}
      title="Não foi possível carregar o calendário."
      className="w-full max-w-lg"
      action={(
        <Button type="button" variant="default" className="min-h-10 px-6 font-semibold">
          Tentar de novo
        </Button>
      )}
    />
  ),
};

export const PublishNoticesStory: StoryObj = {
  name: 'PublishAccountNotices',
  render: () => (
    <PublishAccountNotices
      userNotices={[
        { provider: 'youtube', accountId: 'acc-1', code: 'token_expired', requiresUser: true, notice: 'Reconectar o YouTube' },
        { provider: 'bluesky', accountId: 'acc-2', code: 'publish_unknown', requiresUser: true, notice: 'Não sabemos se publicou' },
      ]}
    />
  ),
};

type MediaArgs = { posterUrl: string };
export const MediaUnavailableStory: StoryObj<MediaArgs> = {
  name: 'MediaUnavailable',
  args: { posterUrl: '' },
  argTypes: { posterUrl: { control: 'text' } },
  render: ({ posterUrl }) => (
    <div style={{ maxWidth: 480 }}>
      <MediaUnavailable posterUrl={posterUrl === '' ? null : posterUrl} />
    </div>
  ),
};

export const NearDuplicateStory: StoryObj = {
  name: 'NearDuplicateNote',
  render: () => (
    <div style={{ maxWidth: 520 }}>
      <NearDuplicateNote similarPost={{ id: 'post-1', title: 'Vídeo da manhã', similarity: 0.92 }} />
    </div>
  ),
};
