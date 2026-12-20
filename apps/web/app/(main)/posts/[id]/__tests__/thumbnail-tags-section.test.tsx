import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { PostDetail } from '@/lib/api';
import type { PostThumbnailTags } from '@/lib/contracts/thumbnail-tags';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: 'en',
    setLocale: vi.fn(),
  }),
}));

import { ThumbnailTagsSection } from '../thumbnail-tags-section';

const POST_ID = 'p1';
const AGENT_TAGS: PostThumbnailTags = {
  tags: { face: 'persona', expression: 'happy', text: 'short', arrow: true, xMark: false, circle: false, background: 'red' },
  source: 'agent',
  updatedAt: '2026-12-20T09:00:00.000Z',
};

function detailWith(thumbnailTags: PostThumbnailTags | null): PostDetail {
  return { slot: { id: POST_ID, thumbnailTags } } as unknown as PostDetail;
}

function Harness({ detailId = POST_ID }: { detailId?: string }) {
  const query = useQuery<PostDetail | null>({ queryKey: ['post-detail', detailId], queryFn: () => new Promise(() => {}), staleTime: Infinity });
  return <ThumbnailTagsSection postId={POST_ID} detailId={detailId} stored={query.data?.slot.thumbnailTags ?? null} />;
}

function setup(stored: PostThumbnailTags | null, detailId: string = POST_ID) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  queryClient.setQueryData(['post-detail', detailId], detailWith(stored));
  render(
    <QueryClientProvider client={queryClient}>
      <Harness detailId={detailId} />
    </QueryClientProvider>,
  );
  return queryClient;
}

function deferredFetch() {
  let settle: (response: Response) => void = () => {};
  const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { settle = resolve; }));
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, settle: (response: Response) => settle(response) };
}

async function choose(user: ReturnType<typeof userEvent.setup>, label: string, option: string) {
  await user.click(screen.getByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name: option }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ThumbnailTagsSection', () => {
  it('shows the agent tags and who set them', () => {
    setup(AGENT_TAGS);
    expect(screen.getByTestId('thumbnail-tags-source')).toHaveTextContent('posts.thumbnailTagsByAgent');
    expect(screen.getByRole('combobox', { name: 'posts.thumbnailTagFace' })).toHaveTextContent('posts.thumbnailFacePersona');
    expect(screen.getByRole('combobox', { name: 'posts.thumbnailTagBackground' })).toHaveTextContent('posts.thumbnailBackgroundRed');
    expect(screen.getByRole('switch', { name: 'posts.thumbnailTagArrow' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'posts.thumbnailTagXMark' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'posts.thumbnailTagsSave' })).toBeDisabled();
  });

  it('writes the optimistic save to the route-id cache entry while saving by slot id', async () => {
    const user = userEvent.setup();
    const routeId = 'batch:9:slot:p1';
    const queryClient = setup(AGENT_TAGS, routeId);
    const { fetchMock, settle } = deferredFetch();
    await choose(user, 'posts.thumbnailTagBackground', 'posts.thumbnailBackgroundBlue');
    await user.click(screen.getByRole('button', { name: 'posts.thumbnailTagsSave' }));
    const expected = { ...AGENT_TAGS.tags, background: 'blue' };
    expect(fetchMock).toHaveBeenCalledWith(`/api/posts/${POST_ID}/thumbnail-tags`, expect.objectContaining({ method: 'PUT' }));
    await waitFor(() => expect(screen.getByTestId('thumbnail-tags-source')).toHaveTextContent('posts.thumbnailTagsByOwner'));
    expect(queryClient.getQueryData<PostDetail>(['post-detail', routeId])?.slot.thumbnailTags?.tags).toEqual(expected);
    expect(queryClient.getQueryData(['post-detail', POST_ID])).toBeUndefined();
    settle(Response.json({ success: false, error: 'boom' }, { status: 500 }));
    expect(await screen.findByRole('alert')).toHaveTextContent('posts.thumbnailTagsError');
    expect(queryClient.getQueryData<PostDetail>(['post-detail', routeId])?.slot.thumbnailTags).toEqual(AGENT_TAGS);
  });

  it('saves the owner correction optimistically and disables the controls while it runs', async () => {
    const user = userEvent.setup();
    const queryClient = setup(AGENT_TAGS);
    const { fetchMock, settle } = deferredFetch();
    await choose(user, 'posts.thumbnailTagBackground', 'posts.thumbnailBackgroundBlue');
    await user.click(screen.getByRole('switch', { name: 'posts.thumbnailTagCircle' }));
    await user.click(screen.getByRole('button', { name: 'posts.thumbnailTagsSave' }));

    const expected = { ...AGENT_TAGS.tags, background: 'blue', circle: true };
    expect(fetchMock).toHaveBeenCalledWith(`/api/posts/${POST_ID}/thumbnail-tags`, expect.objectContaining({ method: 'PUT', body: JSON.stringify({ tags: expected }) }));
    await waitFor(() => expect(screen.getByTestId('thumbnail-tags-source')).toHaveTextContent('posts.thumbnailTagsByOwner'));
    expect(queryClient.getQueryData<PostDetail>(['post-detail', POST_ID])?.slot.thumbnailTags?.tags).toEqual(expected);
    expect(screen.getByRole('button', { name: 'posts.thumbnailTagsSaving' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'posts.thumbnailTagFace' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'posts.thumbnailTagArrow' })).toBeDisabled();

    settle(Response.json({ success: true, thumbnailTags: { tags: expected, source: 'owner', updatedAt: '2026-12-20T10:00:00.000Z' } }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'posts.thumbnailTagsSave' })).toBeDisabled());
    expect(screen.getByRole('switch', { name: 'posts.thumbnailTagArrow' })).toBeEnabled();
    expect(queryClient.getQueryData<PostDetail>(['post-detail', POST_ID])?.slot.thumbnailTags?.updatedAt).toBe('2026-12-20T10:00:00.000Z');
  });

  it('rolls back the stored tags but keeps the owner draft when the save fails', async () => {
    const user = userEvent.setup();
    const queryClient = setup(AGENT_TAGS);
    const { settle } = deferredFetch();
    await choose(user, 'posts.thumbnailTagText', 'posts.thumbnailTextLong');
    await user.click(screen.getByRole('button', { name: 'posts.thumbnailTagsSave' }));
    await waitFor(() => expect(screen.getByTestId('thumbnail-tags-source')).toHaveTextContent('posts.thumbnailTagsByOwner'));

    settle(Response.json({ success: false, error: 'boom' }, { status: 500 }));
    expect(await screen.findByRole('alert')).toHaveTextContent('posts.thumbnailTagsError');
    expect(queryClient.getQueryData<PostDetail>(['post-detail', POST_ID])?.slot.thumbnailTags).toEqual(AGENT_TAGS);
    expect(screen.getByTestId('thumbnail-tags-source')).toHaveTextContent('posts.thumbnailTagsByAgent');
    expect(screen.getByRole('combobox', { name: 'posts.thumbnailTagText' })).toHaveTextContent('posts.thumbnailTextLong');
    expect(screen.getByRole('button', { name: 'posts.thumbnailTagsSave' })).toBeEnabled();
  });

  it('keeps the owner draft of a first save that fails', async () => {
    const user = userEvent.setup();
    setup(null);
    const { settle } = deferredFetch();
    await choose(user, 'posts.thumbnailTagFace', 'posts.thumbnailFaceNone');
    await choose(user, 'posts.thumbnailTagText', 'posts.thumbnailTextNone');
    await choose(user, 'posts.thumbnailTagBackground', 'posts.thumbnailBackgroundDark');
    await user.click(screen.getByRole('button', { name: 'posts.thumbnailTagsSave' }));
    settle(Response.json({ success: false, error: 'boom' }, { status: 500 }));
    expect(await screen.findByRole('alert')).toHaveTextContent('posts.thumbnailTagsError');
    expect(screen.getByTestId('thumbnail-tags-source')).toHaveTextContent('posts.thumbnailTagsEmpty');
    expect(screen.getByRole('combobox', { name: 'posts.thumbnailTagBackground' })).toHaveTextContent('posts.thumbnailBackgroundDark');
    expect(screen.getByRole('button', { name: 'posts.thumbnailTagsSave' })).toBeEnabled();
  });

  it('shows newer stored tags that arrive while no save runs', async () => {
    const queryClient = setup(AGENT_TAGS);
    act(() => {
      queryClient.setQueryData(
        ['post-detail', POST_ID],
        detailWith({ ...AGENT_TAGS, tags: { ...AGENT_TAGS.tags, background: 'green' }, updatedAt: '2026-12-20T11:00:00.000Z' }),
      );
    });
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'posts.thumbnailTagBackground' })).toHaveTextContent('posts.thumbnailBackgroundGreen'),
    );
  });

  it('asks for every tag before the first save, with no expression for a thumbnail without a face', async () => {
    const user = userEvent.setup();
    setup(null);
    const { fetchMock } = deferredFetch();
    expect(screen.getByTestId('thumbnail-tags-source')).toHaveTextContent('posts.thumbnailTagsEmpty');
    const save = screen.getByRole('button', { name: 'posts.thumbnailTagsSave' });
    expect(screen.getByRole('combobox', { name: 'posts.thumbnailTagExpression' })).toBeDisabled();
    await choose(user, 'posts.thumbnailTagFace', 'posts.thumbnailFaceNone');
    expect(screen.getByRole('combobox', { name: 'posts.thumbnailTagExpression' })).toHaveTextContent('posts.thumbnailExpressionNone');
    await choose(user, 'posts.thumbnailTagText', 'posts.thumbnailTextNone');
    expect(save).toBeDisabled();
    await choose(user, 'posts.thumbnailTagBackground', 'posts.thumbnailBackgroundDark');
    expect(save).toBeEnabled();
    await user.click(save);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/posts/${POST_ID}/thumbnail-tags`,
      expect.objectContaining({
        body: JSON.stringify({
          tags: { face: 'none', expression: 'none', text: 'none', arrow: false, xMark: false, circle: false, background: 'dark' },
        }),
      }),
    );
  });

  it('asks for an expression again when a face is added', async () => {
    const user = userEvent.setup();
    setup({ ...AGENT_TAGS, tags: { ...AGENT_TAGS.tags, face: 'none', expression: 'none' } });
    await choose(user, 'posts.thumbnailTagFace', 'posts.thumbnailFaceRealPerson');
    expect(screen.getByRole('combobox', { name: 'posts.thumbnailTagExpression' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'posts.thumbnailTagsSave' })).toBeDisabled();
    await choose(user, 'posts.thumbnailTagExpression', 'posts.thumbnailExpressionSurprised');
    expect(screen.getByRole('button', { name: 'posts.thumbnailTagsSave' })).toBeEnabled();
  });
});
