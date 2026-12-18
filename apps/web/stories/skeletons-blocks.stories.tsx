import type { Meta, StoryObj } from '@storybook/react-vite';

import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { PageLoadingSkeleton } from '@/components/ui/page-loading-skeleton';
import { SkeletonChips, SkeletonField, SkeletonParagraph, SkeletonStack, SkeletonTitle } from '@/components/ui/skeleton-blocks';

const SKELETON_BONES = [
  'account',
  'accounts',
  'new-post',
  'personas',
  'post-detail',
  'posts-calendar',
  'posts-review',
  'posts-scripts',
  'recipes',
] as const;

const meta = {
  title: 'Skeletons/Blocks',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

type TitleArgs = { icon: boolean };
export const Title: StoryObj<TitleArgs> = {
  args: { icon: false },
  argTypes: { icon: { control: 'boolean' } },
  render: ({ icon }) => <SkeletonTitle icon={icon} />,
};

export const TitleWithIcon: StoryObj<TitleArgs> = {
  args: { icon: true },
  render: ({ icon }) => <SkeletonTitle icon={icon} />,
};

type ParagraphArgs = { lines: number };
export const Paragraph: StoryObj<ParagraphArgs> = {
  args: { lines: 3 },
  argTypes: { lines: { control: { type: 'number', min: 1, max: 8, step: 1 } } },
  render: ({ lines }) => (
    <div style={{ maxWidth: 480 }}>
      <SkeletonParagraph lines={lines} />
    </div>
  ),
};

type FieldArgs = { wide: boolean };
export const Field: StoryObj<FieldArgs> = {
  args: { wide: false },
  argTypes: { wide: { control: 'boolean' } },
  render: ({ wide }) => <SkeletonField wide={wide} />,
};

type ChipsArgs = { count: number };
export const Chips: StoryObj<ChipsArgs> = {
  args: { count: 4 },
  argTypes: { count: { control: { type: 'number', min: 0, max: 10, step: 1 } } },
  render: ({ count }) => <SkeletonChips count={count} />,
};

export const Stack: StoryObj = {
  render: () => (
    <div style={{ maxWidth: 480 }}>
      <SkeletonStack count={3} blockClassName="h-16 animate-pulse rounded-xl bg-sunken" />
    </div>
  ),
};

export const PageLoading: StoryObj = {
  render: () => <PageLoadingSkeleton />,
};

export const ComposedPage: StoryObj = {
  parameters: { layout: 'padded' },
  render: () => (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <SkeletonTitle icon />
      <SkeletonParagraph lines={3} />
      <div className="flex flex-wrap gap-4">
        <SkeletonField />
        <SkeletonField wide />
      </div>
      <SkeletonChips count={5} />
      <SkeletonParagraph lines={2} />
    </div>
  ),
};

type BoneyardArgs = { name: (typeof SKELETON_BONES)[number]; loading: boolean };
export const Boneyard: StoryObj<BoneyardArgs> = {
  args: { name: 'accounts', loading: true },
  argTypes: {
    name: { control: 'select', options: [...SKELETON_BONES] },
    loading: { control: 'boolean' },
  },
  render: ({ name, loading }) => (
    <BoneyardSkeleton name={name} loading={loading} fallback={<PageLoadingSkeleton />}>
      <div className="space-y-2">
        <p className="text-sm font-semibold text-ink">Conteúdo real</p>
        <p className="text-sm text-muted-text">Quando loading é false, este conteúdo aparece.</p>
      </div>
    </BoneyardSkeleton>
  ),
};
