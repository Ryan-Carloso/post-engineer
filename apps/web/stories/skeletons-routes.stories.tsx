import type { Meta, StoryObj } from '@storybook/react-vite';

import { AccountSkeleton } from '@/app/(main)/account/account-skeleton';
import { AccountsSkeleton } from '@/app/(main)/accounts/accounts-skeleton';
import { PersonaPageSkeleton } from '@/app/(main)/persona/persona-page-skeleton';
import { PersonasPageSkeleton } from '@/app/(main)/personas/page-skeleton';
import { DetailSkeleton } from '@/app/(main)/posts/[id]/detail-skeleton';
import { PostDetailSkeleton } from '@/app/(main)/posts/[id]/post-detail-skeleton';
import { CalendarLoadingSkeleton, DayCardsSkeleton, DayPostsSkeleton } from '@/app/(main)/posts/loading-skeleton';
import { NewPostSkeleton } from '@/app/(main)/posts/new/new-post-skeleton';
import { GateSkeleton, ReviewDeckSkeleton, ReviewSkeleton } from '@/app/(main)/posts/review/review-skeleton';
import { ScriptsListSkeleton, ScriptsSkeleton } from '@/app/(main)/posts/scripts/scripts-skeleton';
import { RecipesSkeleton } from '@/app/recipes/recipes-skeleton';

const meta = {
  title: 'Skeletons/Routes',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

type Story = StoryObj;

export const Accounts: Story = { render: () => <AccountsSkeleton /> };
export const Account: Story = { render: () => <AccountSkeleton /> };
export const Personas: Story = { render: () => <PersonasPageSkeleton /> };
export const Persona: Story = { render: () => <PersonaPageSkeleton /> };
export const PostDetail: Story = { render: () => <PostDetailSkeleton /> };
export const PostDetailLegacyFrame: Story = { render: () => <DetailSkeleton /> };
export const NewPost: Story = { render: () => <NewPostSkeleton /> };
export const Review: Story = { render: () => <ReviewSkeleton /> };
export const Scripts: Story = { render: () => <ScriptsSkeleton /> };
export const Recipes: Story = { render: () => <RecipesSkeleton /> };

export const PostsCalendar: Story = { render: () => <CalendarLoadingSkeleton /> };

export const DayCards: Story = { render: () => <DayCardsSkeleton /> };

export const DayPosts: Story = { render: () => <DayPostsSkeleton /> };

export const GateInbox: Story = { render: () => <GateSkeleton /> };

export const ReviewDeck: Story = { render: () => <ReviewDeckSkeleton /> };

export const ScriptsList: Story = { render: () => <ScriptsListSkeleton label="Loading scripts" /> };
