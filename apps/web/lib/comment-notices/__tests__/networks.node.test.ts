import { beforeEach, describe, expect, it, vi } from 'vitest';

const list = vi.hoisted(() => vi.fn());
vi.mock('@/lib/metrics/provider-counters', () => ({ ownerAccessToken: vi.fn(async () => 'ig-token') }));
vi.mock('@/lib/upload/handlers', () => ({ getAuthenticatedClient: vi.fn(async () => ({})) }));
vi.mock('@/lib/youtube', () => ({ getYouTubeClient: vi.fn(async () => ({ commentThreads: { list } })) }));

import { readBlueskyComments, readInstagramComments, readYouTubeComments } from '../networks';

const AT = '2030-06-14T10:00:00Z';
const URI = 'at://did:plc:me/app.bsky.feed.post/3abc';

function reply(body: unknown, status = 200): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function comment(channel: string): unknown {
  return { snippet: { publishedAt: AT, authorChannelId: { value: channel } } };
}

beforeEach(() => vi.clearAllMocks());

describe('readYouTubeComments', () => {
  it('reads a whole channel in one call and leaves out what the owner wrote', async () => {
    list.mockResolvedValue({
      data: {
        items: [
          { snippet: { videoId: 'v1', topLevelComment: comment('fan') }, replies: { comments: [comment('me'), comment('other')] } },
          { snippet: { videoId: 'v2', topLevelComment: comment('me') } },
          { snippet: { topLevelComment: comment('fan') } },
        ],
      },
    });
    expect(await readYouTubeComments('u1', 'me')).toEqual([{ externalId: 'v1', at: AT }, { externalId: 'v1', at: AT }]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(list.mock.calls[0][0]).toMatchObject({ allThreadsRelatedToChannelId: 'me', order: 'time' });
  });
});

describe('readBlueskyComments', () => {
  it('counts replies from other people only', async () => {
    const fetchMock = reply({
      thread: {
        replies: [
          { post: { indexedAt: AT, author: { did: 'did:plc:fan' } } },
          { post: { indexedAt: AT, author: { did: 'did:plc:me' } } },
          { notFound: true },
        ],
      },
    });
    expect(await readBlueskyComments(URI)).toEqual([{ externalId: URI, at: AT }]);
    expect(new URL(fetchMock.mock.calls[0][0] as string).searchParams.get('uri')).toBe(URI);
  });

  it('fails when the network refuses the read', async () => {
    reply({ message: 'nope' }, 400);
    await expect(readBlueskyComments(URI)).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('readInstagramComments', () => {
  it('counts comments from other people only', async () => {
    const fetchMock = reply({
      username: 'luna',
      comments: { data: [{ username: 'fan', timestamp: AT }, { username: 'luna', timestamp: AT }, { username: 'x' }] },
    });
    expect(await readInstagramComments('u1', 'a1', 'm1')).toEqual([{ externalId: 'm1', at: AT }]);
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.pathname).toBe('/v23.0/m1');
    expect(url.searchParams.get('access_token')).toBe('ig-token');
  });

  it('returns nothing for a post without comments', async () => {
    reply({ username: 'luna' });
    expect(await readInstagramComments('u1', 'a1', 'm1')).toEqual([]);
  });
});
