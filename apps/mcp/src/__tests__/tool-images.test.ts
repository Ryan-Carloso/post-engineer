import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const loadImage = vi.hoisted(() => vi.fn());

vi.mock('../remote-image.js', () => ({ loadImage }));

vi.mock('../analytics.js', () => ({
  mcpTelemetryHeaders: () => ({}),
  withTelemetryHeaders: (_headers: unknown, run: () => Promise<unknown>) => run(),
  withToolCall: (_tool: string, _action: string, run: () => Promise<unknown>) => run(),
  withTracking: (_toolName: string, handler: (args: unknown) => Promise<unknown>) => async (args: unknown) => handler(args),
}));

import { createPostEngineerMcpServer } from '../index.js';
import { handleListPersonas, handleListSocialAccounts } from '../tools.js';
import { handleGetPost, handleListPosts } from '../tools-posts.js';
import type { PostEngineerClient } from '../client.js';
import type { McpToolResponse } from '../tools-call.js';

const IMAGE = { data: 'YWJj', mimeType: 'image/jpeg', bytes: 3 };

const DEFAULTS = {
  youtube: [],
  instagram: [],
  bluesky: [],
  linkedin: [],
  threads: [],
  facebook: [],
  pinterest: [],
  '3speak': [],
  rumble: [],
  fanvue: [],
  telegram: [],
  tumblr: [],
  wordpress: [], blogger: [],
  ghost: [],

  wordpress: [],

  blogger: [],

  mastodon: [],
  
  
};

function fakeClient(overrides: Record<string, unknown> = {}): PostEngineerClient {
  return {
    baseUrl: 'https://post-engineer.com',
    getHeaders: vi.fn(() => ({})),
    request: vi.fn(async () => ({ success: true, defaults: DEFAULTS })),
    listPersonas: vi.fn(async () => ({ authenticated: true, personas: [] })),
    listSocialAccounts: vi.fn(async () => ({
      authenticated: true,
      refreshPending: false,
      accounts: [],
      message: 'ok',
    })),
    listPosts: vi.fn(async () => ({ success: true, upcoming: [], recent: [], hasAnyPost: false })),
    ...overrides,
  } as unknown as PostEngineerClient;
}

function typesOf(response: McpToolResponse): string[] {
  return response.content.map((block) => block.type);
}

function imagesOf(response: McpToolResponse): Array<{ data: string; mimeType: string }> {
  return response.content.filter((block) => block.type === 'image');
}

function textAt(response: McpToolResponse, index: number): string {
  const block = response.content[index];
  if (!block || block.type !== 'text') throw new Error(`expected text at ${index}`);
  return block.text;
}

beforeEach(() => {
  loadImage.mockReset();
  loadImage.mockResolvedValue(IMAGE);
});

describe('accounts list images', () => {
  const ACCOUNTS = [
    { provider: 'youtube', recordId: 'r1', channelId: 'UC1', channelName: 'Chan', thumbnail: '/yt.png', connectedAt: 1, lastUsed: 1 },
    { provider: 'bluesky', recordId: 'r2', did: 'did:1', handle: 'a.bsky.social', avatar: 'https://cdn.bsky.app/a.png', connectedAt: 1, lastUsed: 1 },
    { provider: 'telegram', recordId: 'r3', providerAccountId: 'tg1', accountName: 'Group', connectedAt: 1, lastUsed: 1 },
  ];

  it('adds the channel avatar after the JSON text and skips an account without one', async () => {
    const client = fakeClient({
      listSocialAccounts: vi.fn(async () => ({ authenticated: true, refreshPending: false, accounts: ACCOUNTS, message: 'ok' })),
    });
    const response = await handleListSocialAccounts(client);
    expect(typesOf(response)).toEqual(['text', 'text', 'image', 'text', 'image']);
    expect(textAt(response, 1)).toBe('youtube "Chan" (UC1):');
    expect(textAt(response, 3)).toBe('bluesky "a.bsky.social" (did:1):');
    expect(loadImage).toHaveBeenCalledTimes(2);
  });

  it('filters the accounts and the images by provider before building the blocks', async () => {
    const client = fakeClient({
      listSocialAccounts: vi.fn(async () => ({ authenticated: true, refreshPending: false, accounts: ACCOUNTS, message: 'ok' })),
    });
    const response = await handleListSocialAccounts(client, { provider: 'bluesky' });
    expect(typesOf(response)).toEqual(['text', 'text', 'image']);
    expect(textAt(response, 1)).toBe('bluesky "a.bsky.social" (did:1):');
    expect(JSON.parse(textAt(response, 0)).accounts).toHaveLength(1);
    expect(loadImage).toHaveBeenCalledTimes(1);
    expect(loadImage).toHaveBeenCalledWith('https://cdn.bsky.app/a.png', { baseUrl: 'https://post-engineer.com' });
  });
});

describe('personas list images', () => {
  function persona(index: number, extra: Record<string, unknown> = {}) {
    return {
      id: `p${index}`,
      name: `Persona ${index}`,
      createdAt: '2026-01-01T00:00:00Z',
      avatarUrl: `/p${index}.png`,
      aiLabel: false,
      boundAccounts: DEFAULTS,
      ...extra,
    };
  }

  it('adds at most ten persona photos and prefers avatarUrl over photoUrl', async () => {
    const personas = Array.from({ length: 12 }, (_, index) => persona(index + 1));
    personas[0] = persona(1, { photoUrl: 'https://supabase.co/photo.png' });
    personas[11] = persona(12, { avatarUrl: undefined });
    const client = fakeClient({
      listPersonas: vi.fn(async () => ({ authenticated: true, personas })),
    });
    const response = await handleListPersonas(client);
    expect(imagesOf(response)).toHaveLength(10);
    expect(loadImage).toHaveBeenCalledTimes(10);
    expect(loadImage).toHaveBeenNthCalledWith(1, '/p1.png', { baseUrl: 'https://post-engineer.com' });
    expect(textAt(response, 1)).toBe('persona "Persona 1" (p1):');
  });


  it('returns the text without an image when the persona has no photo', async () => {
    const client = fakeClient({
      listPersonas: vi.fn(async () => ({ authenticated: true, personas: [persona(1, { avatarUrl: undefined })] })),
    });
    const response = await handleListPersonas(client);
    expect(typesOf(response)).toEqual(['text']);
    expect(loadImage).not.toHaveBeenCalled();
  });

  it('returns the persona photo on get', async () => {
    const matching = {
      id: 'p1',
      name: 'Maria',
      createdAt: '2026-01-01T00:00:00Z',
      avatarUrl: '/persona.png',
      photoUrl: 'https://supabase.co/photo.png',
      aiLabel: false,
      boundAccounts: DEFAULTS,
    };
    const client = fakeClient({
      listPersonas: vi.fn(async () => ({ authenticated: true, personas: [matching] })),
    });
    const server = createPostEngineerMcpServer(client);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcpClient = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);
    try {
      const response = (await mcpClient.callTool({ name: 'personas', arguments: { action: 'get', persona: 'Maria' } })) as McpToolResponse;
      expect(typesOf(response)).toEqual(['text', 'text', 'image']);
      expect(textAt(response, 1)).toBe('persona "Maria" (p1):');
      expect(loadImage).toHaveBeenCalledWith('/persona.png', { baseUrl: 'https://post-engineer.com' });
    } finally {
      await mcpClient.close();
    }
  });
});

describe('posts get images', () => {
  const DETAIL = {
    success: true,
    slot: {
      id: 'slot-1',
      scheduleId: 'sched-1',
      slotAt: '2026-11-07T00:00:00Z',
      status: 'published',
      title: 'Gym',
      error: null,
      publishedAt: '2026-11-07T00:01:00Z',
      publishLinks: [],
      userNotices: [],
      providerFailures: [],
      firstComment: null,
      commentWarnings: [],
      retry: null,
      postUrl: null,
      media: { kind: 'image', url: '/media.png', contentType: 'image/png' },
      customThumbnailUrl: '/thumb.png',
    },
    schedule: {
      id: 'sched-1',
      personaId: null,
      providers: ['youtube'],
      youtubeAccountIds: ['UC-1'],
      instagramAccountIds: [],
      linkedinAccountIds: [],
      blueskyAccountIds: [],
      threadsAccountIds: [],
      facebookAccountIds: [],
      pinterestAccountIds: [],
      pinterestBoardId: null,
      threespeakAccountIds: [],
      rumbleAccountIds: [],
      fanvueAccountIds: [],
      telegramAccountIds: [],
      tumblrAccountIds: [],
      wordpressAccountIds: [], bloggerAccountIds: [],
      ghostAccountIds: [],

      wordpressAccountIds: [],

      bloggerAccountIds: [],

      mastodonAccountIds: [],
      
      
      timezone: 'UTC',
      publishMode: 'scheduled',
    },
    persona: null,
    script: null,
    metrics: [],
  };

  it('adds the thumbnail and the image media after the JSON text', async () => {
    const client = fakeClient({
      request: vi.fn(async () => DETAIL),
    });
    const response = await handleGetPost(client, { postId: 'slot-1' });
    expect(typesOf(response)).toEqual(['text', 'text', 'image', 'text', 'image']);
    expect(textAt(response, 1)).toBe('post "Gym" (slot-1) thumbnail:');
    expect(textAt(response, 3)).toBe('post "Gym" (slot-1) media:');
  });

  it('shows only the thumbnail for a video post', async () => {
    const detail = {
      ...DETAIL,
      slot: {
        ...DETAIL.slot,
        media: { kind: 'upload', url: '/video.mp4', contentType: 'video/mp4' },
      },
    };
    const client = fakeClient({ request: vi.fn(async () => detail) });
    const response = await handleGetPost(client, { postId: 'slot-1' });
    expect(typesOf(response)).toEqual(['text', 'text', 'image']);
    expect(textAt(response, 1)).toBe('post "Gym" (slot-1) thumbnail:');
  });


  it('shows only the image media when there is no custom thumbnail', async () => {
    const detail = {
      ...DETAIL,
      slot: { ...DETAIL.slot, media: { kind: 'image', url: '/media.png', contentType: 'image/png' }, customThumbnailUrl: null },
    };
    const client = fakeClient({ request: vi.fn(async () => detail) });
    const response = await handleGetPost(client, { postId: 'slot-1' });
    expect(typesOf(response)).toEqual(['text', 'text', 'image']);
    expect(textAt(response, 1)).toBe('post "Gym" (slot-1) media:');
  });

  it('skips an image media whose URL is gone', async () => {
    const detail = {
      ...DETAIL,
      slot: { ...DETAIL.slot, media: { kind: 'image', url: null, contentType: 'image/png' }, customThumbnailUrl: null },
    };
    const client = fakeClient({ request: vi.fn(async () => detail) });
    const response = await handleGetPost(client, { postId: 'slot-1' });
    expect(typesOf(response)).toEqual(['text']);
    expect(loadImage).not.toHaveBeenCalled();
  });

  it('does not add images to the posts list', async () => {
    const client = fakeClient();
    const response = await handleListPosts(client, {});
    expect(typesOf(response)).toEqual(['text']);
    expect(loadImage).not.toHaveBeenCalled();
  });
});
