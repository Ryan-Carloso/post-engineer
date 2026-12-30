import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockPost = vi.fn();
const mockGet = vi.fn();

vi.mock('axios', () => ({
  default: {
    post: (...args: unknown[]) => mockPost(...args),
    get: (...args: unknown[]) => mockGet(...args),
    isAxiosError: vi.fn((err: unknown) => Boolean(err && typeof err === 'object' && 'isAxiosError' in err)),
  },
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), generateLogId: () => 'log-1', logUploadProgress: vi.fn() },
}));

import { InstagramApiError } from '@/lib/errors';
import { isAmbiguousInstagramError } from '@/lib/instagram-container';
import { logger } from '@/lib/logger';
import { INSTAGRAM_AUTO_PUBLISH_WINDOW_MS, publishInstagramAccount } from '@/lib/upload/instagram-remote';
import { parsePendingRemote, remoteAccountResult, type PendingRemote, type PublishCall } from '@/lib/upload/remote-work';

const NOW = new Date('2026-12-26T12:00:00.000Z');
const CAPTION = 'Official money moved today';

function minutesAgo(minutes: number): string {
  return new Date(NOW.getTime() - minutes * 60_000).toISOString();
}

function makeCall(resume: PendingRemote | null, remembered: PendingRemote[] = []): PublishCall {
  return {
    signal: new AbortController().signal,
    resumeFor: () => resume,
    remember: async (_accountId, remote) => {
      remembered.push(remote);
    },
    clock: () => new Date(NOW),
    sleep: async () => undefined,
  };
}

const input = {
  igUserId: 'ig-1',
  accessToken: 'tok',
  caption: CAPTION,
  mediaUrl: 'https://example.com/v.mp4',
  isVideo: true,
  aiLabel: false,
};

function containerState(status: string) {
  return { data: { status_code: status } };
}

function recentMedia(items: Array<Record<string, unknown>>) {
  return { data: { data: items } };
}

function livePost(timestamp = minutesAgo(1)) {
  return {
    id: 'post-live-1',
    caption: CAPTION,
    media_type: 'VIDEO',
    permalink: 'https://instagram.com/reel/live1',
    timestamp,
  };
}

function routeGet(status: string, recent: Array<Record<string, unknown>> = []) {
  mockGet.mockImplementation((url: string) => {
    if (url.includes('/media')) return Promise.resolve(recentMedia(recent));
    if (url.includes('post-2')) return Promise.resolve({ data: { permalink: 'https://instagram.com/reel/post2' } });
    return Promise.resolve(containerState(status));
  });
}

function reconcilingWarns(): unknown[][] {
  return vi.mocked(logger.warn).mock.calls.filter((call) => call[0] === '[instagram] publish reconciling');
}

function reconcilingInfos(): unknown[][] {
  return vi.mocked(logger.info).mock.calls.filter((call) => call[0] === '[instagram] publish reconciling');
}

function publishPosts(): unknown[][] {
  return mockPost.mock.calls.filter((call) => String(call[0]).includes('media_publish'));
}

function createPosts(): unknown[][] {
  return mockPost.mock.calls.filter((call) => String(call[0]).endsWith('/media'));
}

describe('Instagram publish reconciliation', () => {
  beforeEach(() => {
    mockPost.mockReset();
    mockGet.mockReset();
    vi.mocked(logger.warn).mockClear();
    vi.mocked(logger.info).mockClear();
    vi.mocked(logger.error).mockClear();
  });

  it('parks an ambiguous media_publish timeout as reconciling with a warning, then recovers the live post without a second publish', async () => {
    const remembered: PendingRemote[] = [];
    mockPost
      .mockResolvedValueOnce({ data: { id: 'c1' } })
      .mockRejectedValueOnce(
        Object.assign(new Error('timeout of 15000ms exceeded'), { isAxiosError: true, code: 'ECONNABORTED' }),
      );
    mockGet.mockResolvedValue(containerState('FINISHED'));

    const error = await publishInstagramAccount(makeCall(null, remembered), input).catch((caught: unknown) => caught);
    const parked = remoteAccountResult('ig-1', error);
    expect(parked?.errorCode).toBe('publish_processing');
    const pending = parked && 'pendingRemote' in parked ? parked.pendingRemote : undefined;
    expect(pending).toMatchObject({ id: 'c1', stage: 'reconciling', publishAttemptedAt: NOW.toISOString() });
    expect(pending?.captionHash).toMatch(/^[0-9a-f]{64}$/);
    expect(remembered.some((remote) => remote.publishAttemptedAt === NOW.toISOString())).toBe(true);
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      '[instagram] API error, will reconcile or retry',
      expect.objectContaining({ context: 'publishContainer' }),
    );

    mockPost.mockReset();
    mockGet.mockReset();
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(url.includes('/media') ? recentMedia([livePost()]) : containerState('FINISHED')),
    );
    const recovered = await publishInstagramAccount(makeCall(pending ?? null), input);
    expect(recovered).toMatchObject({ postId: 'post-live-1', permalink: 'https://instagram.com/reel/live1' });
    expect(publishPosts()).toHaveLength(0);
    expect(createPosts()).toHaveLength(0);
  });

  it('recovers a PUBLISHED container from an old pendingRemote shape with the real post id', async () => {
    const old = parsePendingRemote({ id: 'c-old', checks: 3, firstCheckAt: minutesAgo(40) });
    expect(old).not.toBeNull();
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(url.includes('/media') ? recentMedia([livePost(minutesAgo(30))]) : containerState('PUBLISHED')),
    );
    const recovered = await publishInstagramAccount(makeCall(old), input);
    expect(recovered?.postId).toBe('post-live-1');
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('republishes the same creation_id once after the grace window when nothing is live', async () => {
    const resume: PendingRemote = {
      id: 'c1',
      checks: 2,
      firstCheckAt: minutesAgo(30),
      stage: 'reconciling',
      publishAttemptedAt: minutesAgo(10),
    };
    routeGet('FINISHED');
    mockPost.mockResolvedValue({ data: { id: 'post-2' } });
    const result = await publishInstagramAccount(makeCall(resume), input);
    expect(result?.postId).toBe('post-2');
    expect(publishPosts()).toHaveLength(1);
    expect(publishPosts()[0]?.[2]).toMatchObject({ params: { creation_id: 'c1' } });
    expect(createPosts()).toHaveLength(0);
  });

  it('waits out the grace window before republishing', async () => {
    const resume: PendingRemote = {
      id: 'c1',
      checks: 1,
      firstCheckAt: minutesAgo(10),
      stage: 'reconciling',
      publishAttemptedAt: minutesAgo(1),
    };
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(url.includes('/media') ? recentMedia([]) : containerState('FINISHED')),
    );
    const error = await publishInstagramAccount(makeCall(resume), input).catch((caught: unknown) => caught);
    const parked = remoteAccountResult('ig-1', error);
    expect(parked?.errorCode).toBe('publish_processing');
    const pending = parked && 'pendingRemote' in parked ? parked.pendingRemote : undefined;
    expect(pending?.nextCheckAt).toBe(new Date(NOW.getTime() + 4 * 60_000).toISOString());
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('measures the republish grace from the latest ambiguous POST, not the first', async () => {
    const resume: PendingRemote = {
      id: 'c1',
      checks: 3,
      firstCheckAt: minutesAgo(60),
      stage: 'reconciling',
      publishAttemptedAt: minutesAgo(50),
      lastPublishAttemptedAt: minutesAgo(2),
    };
    routeGet('FINISHED');
    const error = await publishInstagramAccount(makeCall(resume), input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', error)?.errorCode).toBe('publish_processing');
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('treats 2207006 as already consumed and reconciles instead of creating a new container', async () => {
    const resume: PendingRemote = {
      id: 'c1',
      checks: 2,
      firstCheckAt: minutesAgo(30),
      stage: 'reconciling',
      publishAttemptedAt: minutesAgo(10),
    };
    let mediaReads = 0;
    mockGet.mockImplementation((url: string) => {
      if (!url.includes('/media')) return Promise.resolve(containerState('FINISHED'));
      mediaReads += 1;
      return Promise.resolve(recentMedia(mediaReads >= 3 ? [livePost()] : []));
    });
    mockPost.mockRejectedValue(
      Object.assign(new Error('Media has already been published'), {
        isAxiosError: true,
        response: { status: 400, data: { error: { message: 'already published', code: 24, error_subcode: 2207006 } } },
      }),
    );
    const result = await publishInstagramAccount(makeCall(resume), input);
    expect(result?.postId).toBe('post-live-1');
    expect(createPosts()).toHaveLength(0);
    expect(publishPosts()).toHaveLength(1);
  });

  it('logs a warning, never an error, for a subcode-only ambiguous publish failure (2207008)', async () => {
    mockPost
      .mockResolvedValueOnce({ data: { id: 'c1' } })
      .mockRejectedValueOnce(
        Object.assign(new Error('Media is still processing'), {
          isAxiosError: true,
          response: { status: 400, data: { error: { message: 'still processing', code: 24, error_subcode: 2207008 } } },
        }),
      );
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(url.includes('/media') ? recentMedia([]) : containerState('FINISHED')),
    );

    const error = await publishInstagramAccount(makeCall(null), input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', error)?.errorCode).toBe('publish_processing');
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      '[instagram] API error, will reconcile or retry',
      expect.objectContaining({ context: 'publishContainer', status: 400 }),
    );
  });

  it('keeps parking a still-processing container past the old 30-minute cap', async () => {
    const resume: PendingRemote = {
      id: 'c1',
      checks: 8,
      firstCheckAt: minutesAgo(40),
      stage: 'reconciling',
      publishAttemptedAt: minutesAgo(35),
    };
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(url.includes('/media') ? recentMedia([]) : containerState('IN_PROGRESS')),
    );
    const error = await publishInstagramAccount(makeCall(resume), input).catch((caught: unknown) => caught);
    const parked = remoteAccountResult('ig-1', error);
    expect(parked?.errorCode).toBe('publish_processing');
    const pending = parked && 'pendingRemote' in parked ? parked.pendingRemote : undefined;
    expect(pending?.id).toBe('c1');
    expect(Date.parse(pending?.nextCheckAt ?? '')).toBeGreaterThan(NOW.getTime());
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('warns only once for a fresh container that stays processing through the first-poll loop, demoting repeats to info', async () => {
    mockPost.mockResolvedValue({ data: { id: 'c1' } });
    mockGet.mockResolvedValue(containerState('IN_PROGRESS'));
    const error = await publishInstagramAccount(makeCall(null), input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', error)?.errorCode).toBe('publish_processing');
    expect(reconcilingWarns()).toHaveLength(1);
    expect(reconcilingWarns()[0]?.[1]).toMatchObject({ creation_id: 'c1' });
    expect(reconcilingInfos().length).toBeGreaterThanOrEqual(2);
    expect(reconcilingInfos()[0]?.[1]).toMatchObject({ creation_id: 'c1' });
    expect(reconcilingInfos()[0]?.[1]).toHaveProperty('checks');
    expect(reconcilingInfos()[0]?.[1]).toHaveProperty('next_check_at');
  });

  it('logs info, never a warning, for a resumed still-processing container inside the 6h window', async () => {
    const resume: PendingRemote = {
      id: 'c1',
      checks: 8,
      firstCheckAt: minutesAgo(40),
      stage: 'reconciling',
      publishAttemptedAt: minutesAgo(35),
    };
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(url.includes('/media') ? recentMedia([]) : containerState('IN_PROGRESS')),
    );
    const error = await publishInstagramAccount(makeCall(resume), input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', error)?.errorCode).toBe('publish_processing');
    expect(reconcilingWarns()).toHaveLength(0);
    expect(reconcilingInfos()).toHaveLength(1);
    expect(reconcilingInfos()[0]?.[1]).toMatchObject({ creation_id: 'c1', checks: 9 });
  });

  it('warns once more for a resumed still-processing container past the 6h window', async () => {
    const startedAt = new Date(NOW.getTime() - INSTAGRAM_AUTO_PUBLISH_WINDOW_MS - 60_000).toISOString();
    const resume: PendingRemote = {
      id: 'c1',
      checks: 4,
      firstCheckAt: startedAt,
      stage: 'reconciling',
      publishAttemptedAt: startedAt,
    };
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(url.includes('/media') ? recentMedia([]) : containerState('IN_PROGRESS')),
    );
    const error = await publishInstagramAccount(makeCall(resume), input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', error)?.errorCode).toBe('publish_processing');
    expect(reconcilingWarns()).toHaveLength(1);
    expect(reconcilingWarns()[0]?.[1]).toMatchObject({ creation_id: 'c1' });
    expect(reconcilingInfos()).toHaveLength(0);
  });

  it('still warns for a park after an ambiguous publish error', async () => {
    mockPost
      .mockResolvedValueOnce({ data: { id: 'c1' } })
      .mockRejectedValueOnce(
        Object.assign(new Error('timeout of 15000ms exceeded'), { isAxiosError: true, code: 'ECONNABORTED' }),
      );
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(url.includes('/media') ? recentMedia([]) : containerState('FINISHED')),
    );
    const error = await publishInstagramAccount(makeCall(null), input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', error)?.errorCode).toBe('publish_processing');
    expect(reconcilingWarns()).toHaveLength(1);
    expect(reconcilingInfos()).toHaveLength(0);
  });

  it('surfaces ERROR containers as remoteTerminal so a fresh container counts as an attempt', async () => {
    const resume: PendingRemote = { id: 'c1', checks: 1, firstCheckAt: minutesAgo(10) };
    mockGet.mockResolvedValue(containerState('ERROR'));
    const error = await publishInstagramAccount(makeCall(resume), input).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ remoteTerminal: true });
  });

  it('ends as publish_unknown with evidence preserved at the 23h reconcile deadline', async () => {
    const resume: PendingRemote = {
      id: 'c1',
      checks: 9,
      firstCheckAt: minutesAgo(24 * 60),
      stage: 'reconciling',
      publishAttemptedAt: minutesAgo(23 * 60),
    };
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(url.includes('/media') ? recentMedia([]) : containerState('IN_PROGRESS')),
    );
    const error = await publishInstagramAccount(makeCall(resume), input).catch((caught: unknown) => caught);
    const result = remoteAccountResult('ig-1', error);
    expect(result?.errorCode).toBe('publish_unknown');
    expect(result && 'pendingRemote' in result ? result.pendingRemote?.id : undefined).toBe('c1');
    expect(result && 'detail' in result ? result.detail : undefined).toContain('c1');
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('does not auto-publish after the auto-publish window, only reconciles', async () => {
    const attemptedAt = new Date(NOW.getTime() - INSTAGRAM_AUTO_PUBLISH_WINDOW_MS - 60_000).toISOString();
    const resume: PendingRemote = {
      id: 'c1',
      checks: 4,
      firstCheckAt: attemptedAt,
      stage: 'reconciling',
      publishAttemptedAt: attemptedAt,
    };
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(url.includes('/media') ? recentMedia([]) : containerState('FINISHED')),
    );
    const error = await publishInstagramAccount(makeCall(resume), input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', error)?.errorCode).toBe('publish_processing');
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('does not publish when persisting the intent fails', async () => {
    mockPost.mockResolvedValue({ data: { id: 'c1' } });
    mockGet.mockResolvedValue(containerState('FINISHED'));
    const call = makeCall(null);
    let remembers = 0;
    call.remember = async () => {
      remembers += 1;
      if (remembers >= 2) throw new Error('persist failed');
    };
    const error = await publishInstagramAccount(call, input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', error)?.errorCode).toBe('publish_processing');
    expect(publishPosts()).toHaveLength(0);
  });

  it('allows at most one media_publish POST for concurrent wakeups of the same container', async () => {
    const resume: PendingRemote = {
      id: 'c1',
      checks: 2,
      firstCheckAt: minutesAgo(30),
      stage: 'reconciling',
      publishAttemptedAt: minutesAgo(10),
    };
    routeGet('FINISHED');
    let release: ((value: unknown) => void) | undefined;
    mockPost.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const first = publishInstagramAccount(makeCall(resume), input);
    await vi.waitFor(() => expect(publishPosts()).toHaveLength(1));
    const secondError = await publishInstagramAccount(makeCall(resume), input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', secondError)?.errorCode).toBe('publish_processing');
    release?.({ data: { id: 'post-2' } });
    await expect(first).resolves.toMatchObject({ postId: 'post-2' });
    expect(publishPosts()).toHaveLength(1);
  });

  it('parks a concurrent fresh wakeup that arrives after the container was remembered, without a second publish', async () => {
    let stored: PendingRemote | null = null;
    const call = makeCall(null);
    call.resumeFor = () => stored;
    call.remember = async (_accountId, remote) => {
      stored = remote;
    };
    let releaseSleep: (() => void) | undefined;
    let sleeps = 0;
    call.sleep = async () => {
      sleeps += 1;
      if (sleeps === 1) {
        await new Promise<void>((resolve) => {
          releaseSleep = resolve;
        });
      }
    };
    let containerReads = 0;
    mockGet.mockImplementation((url: string) => {
      if (url.includes('/media')) return Promise.resolve(recentMedia([]));
      if (url.includes('post-2')) return Promise.resolve({ data: { permalink: 'https://instagram.com/reel/post2' } });
      containerReads += 1;
      return Promise.resolve(containerState(containerReads === 1 ? 'IN_PROGRESS' : 'FINISHED'));
    });
    mockPost.mockImplementation((url: string) =>
      Promise.resolve(String(url).endsWith('/media') ? { data: { id: 'c1' } } : { data: { id: 'post-2' } }),
    );
    const first = publishInstagramAccount(call, input);
    await vi.waitFor(() => expect(sleeps).toBe(1));
    const secondError = await publishInstagramAccount(call, input).catch((caught: unknown) => caught);
    const parked = remoteAccountResult('ig-1', secondError);
    expect(parked?.errorCode).toBe('publish_processing');
    const pending = parked && 'pendingRemote' in parked ? parked.pendingRemote : undefined;
    expect(pending?.id).toBe('c1');
    expect(publishPosts()).toHaveLength(0);
    releaseSleep?.();
    await expect(first).resolves.toMatchObject({ postId: 'post-2' });
    expect(publishPosts()).toHaveLength(1);
    expect(createPosts()).toHaveLength(1);
  });

  it('never parks a concurrent fresh wakeup under a fabricated container id', async () => {
    let stored: PendingRemote | null = null;
    const call = makeCall(null);
    call.resumeFor = () => stored;
    call.remember = async (_accountId, remote) => {
      stored = remote;
    };
    routeGet('FINISHED', [livePost()]);
    let releaseCreate: ((value: unknown) => void) | undefined;
    mockPost.mockImplementation((url: string) =>
      String(url).endsWith('/media')
        ? new Promise((resolve) => {
          releaseCreate = resolve;
        })
        : Promise.resolve({ data: { id: 'post-2' } }),
    );
    const first = publishInstagramAccount(call, input);
    await vi.waitFor(() => expect(createPosts()).toHaveLength(1));
    const second = publishInstagramAccount(call, input).catch((caught: unknown) => caught);
    releaseCreate?.({ data: { id: 'c1' } });
    await expect(first).resolves.toMatchObject({ postId: 'post-2' });
    const secondOutcome = await second;
    if (secondOutcome instanceof Error) {
      const parked = remoteAccountResult('ig-1', secondOutcome);
      const pending = parked && 'pendingRemote' in parked ? parked.pendingRemote : undefined;
      expect(pending?.id).toBe('c1');
    } else {
      expect(secondOutcome).toMatchObject({ postId: 'post-live-1' });
    }
    expect(createPosts()).toHaveLength(1);
    expect(publishPosts()).toHaveLength(1);
  });

  it('does not treat a non-axios internal error as an ambiguous publish outcome', async () => {
    expect(isAmbiguousInstagramError(new InstagramApiError('internal bug', 500))).toBe(false);
    expect(isAmbiguousInstagramError(new InstagramApiError('busy', 400, undefined, 2))).toBe(true);
    mockPost
      .mockResolvedValueOnce({ data: { id: 'c1' } })
      .mockRejectedValueOnce(new Error('internal bug'));
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(url.includes('/media') ? recentMedia([]) : containerState('FINISHED')),
    );
    const error = await publishInstagramAccount(makeCall(null), input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', error)).toBeNull();
    expect(error).toMatchObject({ message: 'internal bug' });
    expect(logger.error).toHaveBeenCalledWith(
      '[instagram] NON-AXIOS ERROR',
      expect.any(Error),
      expect.objectContaining({ context: 'publishContainer' }),
    );
  });

  it('polls a fresh container through processing, then publishes when ready', async () => {
    mockPost
      .mockResolvedValueOnce({ data: { id: 'c1' } })
      .mockResolvedValueOnce({ data: { id: 'post-9' } });
    let reads = 0;
    mockGet.mockImplementation((url: string) => {
      if (url.includes('post-9')) return Promise.resolve({ data: { permalink: 'https://instagram.com/reel/post9' } });
      reads += 1;
      return Promise.resolve(containerState(reads < 3 ? 'IN_PROGRESS' : 'FINISHED'));
    });
    const result = await publishInstagramAccount(makeCall(null), input);
    expect(result?.postId).toBe('post-9');
    expect(publishPosts()).toHaveLength(1);
  });

  it('parks a fresh container that stays processing past the first poll window', async () => {
    mockPost.mockResolvedValue({ data: { id: 'c1' } });
    mockGet.mockResolvedValue(containerState('IN_PROGRESS'));
    const error = await publishInstagramAccount(makeCall(null), input).catch((caught: unknown) => caught);
    const parked = remoteAccountResult('ig-1', error);
    expect(parked?.errorCode).toBe('publish_processing');
    expect(publishPosts()).toHaveLength(0);
  });

  it('parks when reading the container fails ambiguously, and ends unknown at the deadline', async () => {
    const timeout = Object.assign(new Error('timeout of 15000ms exceeded'), { isAxiosError: true });
    mockGet.mockRejectedValue(timeout);
    const resume: PendingRemote = { id: 'c1', checks: 2, firstCheckAt: minutesAgo(60), stage: 'reconciling', publishAttemptedAt: minutesAgo(50) };
    const error = await publishInstagramAccount(makeCall(resume), input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', error)?.errorCode).toBe('publish_processing');
    expect(logger.error).not.toHaveBeenCalled();

    const old: PendingRemote = { ...resume, firstCheckAt: minutesAgo(24 * 60) };
    const deadlineError = await publishInstagramAccount(makeCall(old), input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', deadlineError)?.errorCode).toBe('publish_unknown');
  });

  it('does not match recent media with the wrong caption, type, or an old timestamp', async () => {
    const resume: PendingRemote = {
      id: 'c1',
      checks: 2,
      firstCheckAt: minutesAgo(30),
      stage: 'reconciling',
      publishAttemptedAt: minutesAgo(10),
    };
    routeGet('PUBLISHED', [
      { id: 'other', caption: 'Something else', media_type: 'VIDEO', timestamp: minutesAgo(1) },
      { id: 'image', caption: CAPTION, media_type: 'IMAGE', timestamp: minutesAgo(1) },
      { id: 'stale', caption: CAPTION, media_type: 'VIDEO', timestamp: minutesAgo(120) },
      { caption: CAPTION, media_type: 'VIDEO', timestamp: minutesAgo(1) },
    ]);
    const error = await publishInstagramAccount(makeCall(resume), input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', error)?.errorCode).toBe('publish_processing');
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('treats Meta code 2 on publish as ambiguous and parks instead of failing', async () => {
    mockPost
      .mockResolvedValueOnce({ data: { id: 'c1' } })
      .mockRejectedValueOnce(
        Object.assign(new Error('Service temporarily unavailable'), {
          isAxiosError: true,
          response: { status: 400, data: { error: { message: 'Service temporarily unavailable', code: 2 } } },
        }),
      );
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(url.includes('/media') ? recentMedia([]) : containerState('FINISHED')),
    );
    const error = await publishInstagramAccount(makeCall(null), input).catch((caught: unknown) => caught);
    expect(remoteAccountResult('ig-1', error)?.errorCode).toBe('publish_processing');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('publishes a carousel: one child container per image, then one CAROUSEL container and one publish', async () => {
    const remembered: PendingRemote[] = [];
    mockPost
      .mockResolvedValueOnce({ data: { id: 'child-1' } })
      .mockResolvedValueOnce({ data: { id: 'child-2' } })
      .mockResolvedValueOnce({ data: { id: 'parent-1' } })
      .mockResolvedValueOnce({ data: { id: 'post-9' } });
    mockGet.mockImplementation((url: string) => {
      if (url.includes('post-9')) return Promise.resolve({ data: { permalink: 'https://instagram.com/p/post9' } });
      return Promise.resolve(containerState('FINISHED'));
    });
    const carouselInput = {
      igUserId: 'ig-1',
      accessToken: 'tok',
      caption: CAPTION,
      mediaUrl: 'https://example.com/1.jpg',
      mediaUrls: ['https://example.com/1.jpg', 'https://example.com/2.jpg'],
      isVideo: false,
      aiLabel: false,
    };
    const result = await publishInstagramAccount(makeCall(null, remembered), carouselInput);
    expect(result?.postId).toBe('post-9');
    const creates = createPosts();
    expect(creates).toHaveLength(3);
    const paramsOf = (call: unknown[]): Record<string, unknown> =>
      (call[2] as { params: Record<string, unknown> }).params;
    expect(paramsOf(creates[0])).toMatchObject({ is_carousel_item: true, image_url: 'https://example.com/1.jpg' });
    expect(paramsOf(creates[1])).toMatchObject({ is_carousel_item: true, image_url: 'https://example.com/2.jpg' });
    expect(paramsOf(creates[2])).toMatchObject({ media_type: 'CAROUSEL', children: 'child-1,child-2' });
    expect(publishPosts()).toHaveLength(1);
    expect(remembered.length).toBeGreaterThan(0);
    expect(remembered.every((remote) => remote.id === 'parent-1')).toBe(true);
  });

  it('logs a definitive publish rejection as an error, not a warning-only retry', async () => {
    mockPost
      .mockResolvedValueOnce({ data: { id: 'c1' } })
      .mockRejectedValueOnce(
        Object.assign(new Error('Request failed with status code 400'), {
          isAxiosError: true,
          response: { status: 400, data: { error: { message: 'caption rejected', code: 100 } } },
        }),
      );
    mockGet.mockResolvedValue(containerState('FINISHED'));
    await expect(publishInstagramAccount(makeCall(null), input)).rejects.toThrow('caption rejected');
    expect(logger.error).toHaveBeenCalledWith(
      '[instagram] API ERROR',
      expect.any(Error),
      expect.objectContaining({ context: 'publishContainer', status: 400 }),
    );
  });
});
