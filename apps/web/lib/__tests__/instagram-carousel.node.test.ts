import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockPost = vi.fn();
const mockGet = vi.fn();

vi.mock('axios', () => ({
  default: {
    post: (...args: unknown[]) => mockPost(...args),
    get: (...args: unknown[]) => mockGet(...args),
    isAxiosError: vi.fn((err: unknown) => {
      return err && typeof err === 'object' && 'isAxiosError' in err;
    }),
  },
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    generateLogId: () => 'log-1',
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    logUploadProgress: vi.fn(),
  },
}));

import { createInstagramContainer } from '@/lib/instagram-container';
import { InstagramService } from '@/lib/instagram';

interface PostCall {
  url: string;
  params: Record<string, unknown>;
}

function postCalls(): PostCall[] {
  return mockPost.mock.calls.map((call) => {
    const [url, , config] = call as [string, unknown, { params: Record<string, unknown> }];
    return { url, params: config.params };
  });
}

const base = {
  apiVersion: 'v21.0',
  igUserId: 'ig-1',
  accessToken: 'tok',
  caption: 'cap',
  mediaUrl: 'https://example.com/1.jpg',
  isVideo: false,
  aiLabel: false,
};

describe('instagram carousel containers', () => {
  beforeEach(() => {
    mockPost.mockReset();
    mockGet.mockReset();
    process.env.INSTAGRAM_CLIENT_ID = 'test-id';
    process.env.INSTAGRAM_CLIENT_SECRET = 'test-secret';
    process.env.INSTAGRAM_REDIRECT_URI = 'https://test.com/callback';
  });

  it('creates a carousel item container without a caption', async () => {
    mockPost.mockResolvedValue({ data: { id: 'child-1' } });
    await expect(createInstagramContainer({ ...base, isCarouselItem: true })).resolves.toBe('child-1');
    const [call] = postCalls();
    expect(call?.params.media_type).toBeUndefined();
    expect(call?.params.is_carousel_item).toBe(true);
    expect(call?.params.image_url).toBe('https://example.com/1.jpg');
    expect(call?.params.caption).toBeUndefined();
  });

  it('creates a CAROUSEL container from children ids', async () => {
    mockPost.mockResolvedValue({ data: { id: 'carousel-1' } });
    await expect(createInstagramContainer({ ...base, children: ['child-1', 'child-2'] })).resolves.toBe('carousel-1');
    const [call] = postCalls();
    expect(call?.params.media_type).toBe('CAROUSEL');
    expect(call?.params.children).toBe('child-1,child-2');
    expect(call?.params.caption).toBe('cap');
  });

  it('publishes a carousel by creating children, then the carousel container, then publishing it', async () => {
    let created = 0;
    mockPost.mockImplementation(async (url: string) => {
      if (url.endsWith('/media_publish')) return { data: { id: 'post-1' } };
      created += 1;
      return { data: { id: `container-${created}` } };
    });
    mockGet.mockImplementation(async (url: string) => {
      if (url.includes('fields=permalink') || url.includes('permalink')) return { data: { permalink: 'https://example.com/p/1' } };
      return { data: { status_code: 'FINISHED' } };
    });
    const service = new InstagramService();
    const result = await service.publishCarouselMedia('ig-1', 'tok', 'cap', [
      'https://example.com/1.jpg',
      'https://example.com/2.jpg',
    ]);
    expect(result.postId).toBe('post-1');
    const calls = postCalls();
    const mediaCreates = calls.filter((call) => call.url.endsWith('/media'));
    expect(mediaCreates).toHaveLength(3);
    expect(mediaCreates[0]?.params.is_carousel_item).toBe(true);
    expect(mediaCreates[1]?.params.is_carousel_item).toBe(true);
    expect(mediaCreates[2]?.params.media_type).toBe('CAROUSEL');
    expect(mediaCreates[2]?.params.children).toBe('container-1,container-2');
  });
});
