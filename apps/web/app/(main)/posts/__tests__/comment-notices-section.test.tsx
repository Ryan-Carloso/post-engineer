import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/lib/i18n/provider';
import type { CommentNotice } from '@/lib/api-comment-notices';
import { CommentNoticesSection } from '../comment-notices-section';

let notices: CommentNotice[];
let seenOk: boolean;
let requests: string[];

function notice(id: string, overrides: Partial<CommentNotice> = {}): CommentNotice {
  return { id, postId: `post-${id}`, provider: 'youtube', title: `Video ${id}`, count: 1, url: `https://www.youtube.com/watch?v=${id}`, ...overrides };
}

function show(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><I18nProvider><CommentNoticesSection /></I18nProvider></QueryClientProvider>);
}

async function open(): Promise<ReturnType<typeof within>> {
  const section = within(await screen.findByTestId('home-comments'));
  fireEvent.click(section.getByRole('button', { name: /Ver onde|See where/ }));
  return section;
}

beforeEach(() => {
  notices = [];
  seenOk = true;
  requests = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    requests.push(`${init?.method ?? 'GET'} ${url} ${typeof init?.body === 'string' ? init.body : ''}`.trim());
    if (init?.method === 'POST') return new Response(JSON.stringify({ success: seenOk }), { status: seenOk ? 200 : 500 });
    return new Response(JSON.stringify({ success: true, notices }), { status: 200 });
  }));
});

describe('CommentNoticesSection', () => {
  it('shows nothing when there is no new comment', async () => {
    show();
    await waitFor(() => expect(requests).toEqual(['GET /api/comment-notices']));
    expect(screen.queryByTestId('home-comments')).toBeNull();
  });

  it('adds up the new comments and links each post on its network', async () => {
    notices = [notice('a', { count: 3 }), notice('b', { provider: 'bluesky', url: 'https://bsky.app/profile/x/post/b' })];
    show();
    const section = await open();
    expect(section.getByRole('heading', { level: 2 })).toHaveTextContent(/^4 /);
    const link = section.getByRole('link', { name: /YouTube/ });
    expect(link).toHaveAttribute('href', 'https://www.youtube.com/watch?v=a');
    expect(link).toHaveAttribute('target', '_blank');
    expect(section.getByRole('link', { name: /Bluesky/ })).toHaveAttribute('href', 'https://bsky.app/profile/x/post/b');
  });

  it('clears the notice when the post is opened', async () => {
    notices = [notice('a'), notice('b')];
    show();
    const section = await open();
    fireEvent.click(section.getAllByRole('link', { name: /YouTube/ })[0]);
    await waitFor(() => expect(section.getAllByTestId('comment-notice')).toHaveLength(1));
    expect(requests).toContain('POST /api/comment-notices/seen {"noticeId":"a"}');
  });

  it('brings the notice back and says so when it cannot be cleared', async () => {
    seenOk = false;
    notices = [notice('a')];
    show();
    const section = await open();
    fireEvent.click(section.getByRole('button', { name: /Já vi|Seen/ }));
    expect(await screen.findByText(/Não foi possível marcar como visto|Could not mark as seen/)).toBeInTheDocument();
    expect(screen.getAllByTestId('comment-notice')).toHaveLength(1);
  });

  it('keeps long lists short until asked and works without a link', async () => {
    notices = Array.from({ length: 7 }, (_, index) => notice(String(index), { url: null, title: null }));
    show();
    const section = await open();
    expect(section.getAllByTestId('comment-notice')).toHaveLength(5);
    expect(section.queryByRole('link', { name: /YouTube/ })).toBeNull();
    fireEvent.click(section.getByRole('button', { name: /mais 2|2 more/ }));
    expect(section.getAllByTestId('comment-notice')).toHaveLength(7);
  });
});
