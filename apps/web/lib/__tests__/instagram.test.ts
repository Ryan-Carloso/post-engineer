import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockPost = vi.fn();
const mockGet = vi.fn();
const mockFetch = vi.fn();

vi.mock('axios', () => ({
  default: {
    post: (...args: unknown[]) => mockPost(...args),
    get: (...args: unknown[]) => mockGet(...args),
    isAxiosError: vi.fn((err: unknown) => {
      return err && typeof err === 'object' && 'isAxiosError' in err;
    }),
  },
}));

vi.stubGlobal('fetch', mockFetch);

beforeEach(() => {
  vi.stubGlobal('fetch', mockFetch);
});

vi.mock('@/lib/logger', () => ({
  logger: {
    generateLogId: () => 'log-1',
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    logUploadProgress: vi.fn(),
  },
}));

import { InstagramService } from '@/lib/instagram';
import { InstagramApiError } from '@/lib/errors';
import { logger } from '@/lib/logger';

describe('InstagramService', () => {
  const envBackup = { ...process.env };

  beforeEach(() => {
    process.env.INSTAGRAM_CLIENT_ID = 'test-id';
    process.env.INSTAGRAM_CLIENT_SECRET = 'test-secret';
    process.env.INSTAGRAM_REDIRECT_URI = 'https://test.com/callback';
    mockPost.mockReset();
    mockGet.mockReset();
    mockFetch.mockReset();
  });

  afterEach(() => {
    process.env = { ...envBackup };
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  describe('constructor', () => {
    it('throws if INSTAGRAM_CLIENT_ID is missing', () => {
      delete process.env.INSTAGRAM_CLIENT_ID;
      expect(() => new InstagramService()).toThrow(
        'INSTAGRAM_CLIENT_ID environment variable is required',
      );
    });

    it('throws if INSTAGRAM_CLIENT_SECRET is missing', () => {
      delete process.env.INSTAGRAM_CLIENT_SECRET;
      expect(() => new InstagramService()).toThrow(
        'INSTAGRAM_CLIENT_SECRET environment variable is required',
      );
    });

    it('throws if INSTAGRAM_REDIRECT_URI is missing', () => {
      delete process.env.INSTAGRAM_REDIRECT_URI;
      expect(() => new InstagramService()).toThrow(
        'INSTAGRAM_REDIRECT_URI environment variable is required',
      );
    });

    it('succeeds with all env vars set', () => {
      expect(() => new InstagramService()).not.toThrow();
    });
  });

  describe('getApiVersion', () => {
    it('returns the API version string', () => {
      expect(InstagramService.getApiVersion()).toBe('v23.0');
    });
  });

  describe('getAuthorizationUrl', () => {
    it('returns a properly formatted URL', () => {
      const service = new InstagramService();
      const url = service.getAuthorizationUrl('state-123');

      expect(url).toContain('https://www.instagram.com/oauth/authorize');
      expect(url).toContain('client_id=test-id');
      expect(url).toContain('redirect_uri=');
      expect(url).toContain('response_type=code');
      expect(url).toContain('state=state-123');
      expect(url).toContain('scope=instagram_business');
    });
  });

  describe('exchangeCodeForLongLivedToken', () => {
    const shortLivedBody = { access_token: 'short-token', user_id: '123' };
    const longLivedBody = {
      access_token: 'long-token',
      token_type: 'bearer',
      expires_in: 5184000,
    };

    function mockSuccessfulExchange() {
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify(shortLivedBody), { status: 200 }),
      );
      mockGet.mockResolvedValueOnce({ data: longLivedBody });
    }

    function getTokenExchangeCall(): { url: string; init: RequestInit } {
      const [url, init] = mockFetch.mock.calls[0] as [unknown, RequestInit];
      return { url: String(url), init };
    }

    it('exchanges the code with POST + application/x-www-form-urlencoded (never GET, never JSON)', async () => {
      mockSuccessfulExchange();

      const service = new InstagramService();
      const result = await service.exchangeCodeForLongLivedToken('auth-code');

      expect(result).toEqual({
        accessToken: 'long-token',
        tokenType: 'bearer',
        expiresIn: 5184000,
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const { url, init } = getTokenExchangeCall();
      expect(url).toBe('https://api.instagram.com/oauth/access_token');
      expect(init.method).toBe('POST');
      const headers = init.headers as Record<string, string>;
      expect(headers['Content-Type']).toBe('application/x-www-form-urlencoded');
      expect(init.body).toBeInstanceOf(URLSearchParams);
      const params = init.body as URLSearchParams;
      expect(params.get('client_id')).toBe('test-id');
      expect(params.get('client_secret')).toBe('test-secret');
      expect(params.get('grant_type')).toBe('authorization_code');
      expect(params.get('redirect_uri')).toBe('https://test.com/callback');
      expect(params.get('code')).toBe('auth-code');

      expect(mockGet).toHaveBeenCalledWith(
        'https://graph.instagram.com/access_token',
        expect.objectContaining({
          params: expect.objectContaining({
            grant_type: 'ig_exchange_token',
            access_token: 'short-token',
          }),
        }),
      );
    });

    it('uses the exact Meta-registered redirect_uri in the token exchange', async () => {
      mockSuccessfulExchange();

      const service = new InstagramService(
        'https://post-engineer.com/api/instagram-auth/callback',
      );
      await service.exchangeCodeForLongLivedToken('auth-code');

      const { init } = getTokenExchangeCall();
      expect((init.body as URLSearchParams).get('redirect_uri')).toBe(
        'https://post-engineer.com/api/instagram-auth/callback',
      );
    });

    it('defaults tokenType to bearer when not provided', async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'short', user_id: '1' }), {
          status: 200,
        }),
      );
      mockGet.mockResolvedValueOnce({
        data: { access_token: 'long', expires_in: 100 },
      });

      const service = new InstagramService();
      const result = await service.exchangeCodeForLongLivedToken('code');
      expect(result.tokenType).toBe('bearer');
    });

    it('throws InstagramApiError with Instagram status and body on non-OK response', async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error_message: 'Invalid authorization code' }),
          { status: 400 },
        ),
      );

      const service = new InstagramService();
      const err = await service
        .exchangeCodeForLongLivedToken('bad-code')
        .catch((e: unknown) => e);

      expect(err).toBeInstanceOf(InstagramApiError);
      const message = (err as Error).message;
      expect(message).toContain('400');
      expect(message).toContain('Invalid authorization code');
    });

    it('never exposes client_secret in token exchange errors', async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error_message: 'Invalid client_secret: test-secret' }),
          { status: 400 },
        ),
      );

      const service = new InstagramService();
      const err = await service
        .exchangeCodeForLongLivedToken('code')
        .catch((e: unknown) => e);

      expect(err).toBeInstanceOf(InstagramApiError);
      const message = (err as Error).message;
      expect(message).not.toContain('test-secret');
      expect(message).toContain('[redacted]');
    });

    it('redacts client_secret from raw (non-JSON) error bodies', async () => {
      mockFetch.mockResolvedValueOnce(
        new Response('bad request: secret=test-secret&code=x', { status: 400 }),
      );

      const service = new InstagramService();
      const err = await service
        .exchangeCodeForLongLivedToken('code')
        .catch((e: unknown) => e);

      expect(err).toBeInstanceOf(InstagramApiError);
      const message = (err as Error).message;
      expect(message).not.toContain('test-secret');
      expect(message).toContain('[redacted]');
    });

    it('throws InstagramApiError when the exchange returns no access_token', async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ user_id: '123' }), { status: 200 }),
      );

      const service = new InstagramService();
      await expect(service.exchangeCodeForLongLivedToken('code')).rejects.toThrow(
        InstagramApiError,
      );
    });

    it('throws InstagramApiError when the exchange request fails at network level', async () => {
      mockFetch.mockRejectedValueOnce(new Error('fetch failed'));

      const service = new InstagramService();
      await expect(service.exchangeCodeForLongLivedToken('code')).rejects.toThrow(
        InstagramApiError,
      );
    });

    it('throws InstagramApiError when the long-lived exchange fails', async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify(shortLivedBody), { status: 200 }),
      );
      const axiosError = Object.assign(new Error('Request failed'), {
        isAxiosError: true,
        response: { status: 400, data: { error_message: 'bad token' } },
      });
      mockGet.mockRejectedValueOnce(axiosError);

      const service = new InstagramService();
      await expect(service.exchangeCodeForLongLivedToken('code')).rejects.toThrow(
        InstagramApiError,
      );
    });
  });

  describe('refreshLongLivedToken', () => {
    it('refreshes with ig_refresh_token, a timeout, and returns the new token', async () => {
      mockGet.mockResolvedValueOnce({ data: { access_token: 'fresh', token_type: 'bearer', expires_in: 5184000 } });

      const result = await new InstagramService().refreshLongLivedToken('old-tok');

      expect(result).toEqual({ accessToken: 'fresh', tokenType: 'bearer', expiresIn: 5184000 });
      expect(mockGet).toHaveBeenCalledWith('https://graph.instagram.com/refresh_access_token', {
        params: { grant_type: 'ig_refresh_token', access_token: 'old-tok' },
        timeout: 15_000,
      });
    });

    it('keeps Meta code 190 on an invalidated token', async () => {
      mockGet.mockRejectedValueOnce({
        isAxiosError: true,
        message: 'Request failed with status code 400',
        response: {
          status: 400,
          data: { error: { message: 'Error validating access token', type: 'OAuthException', code: 190 } },
        },
      });

      const error = await new InstagramService().refreshLongLivedToken('old-tok').catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(InstagramApiError);
      expect((error as InstagramApiError).providerCode).toBe(190);
    });

    it.each([
      ['no access token', { expires_in: 100 }, 'Instagram token refresh returned no access token'],
      ['no lifetime', { access_token: 'fresh' }, 'Instagram token refresh returned an invalid expires_in'],
      ['a zero lifetime', { access_token: 'fresh', expires_in: 0 }, 'Instagram token refresh returned an invalid expires_in'],
    ])('rejects a 200 answer with %s', async (_label, body, message) => {
      mockGet.mockResolvedValueOnce({ data: body });
      const error = await new InstagramService().refreshLongLivedToken('old-tok').catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(InstagramApiError);
      expect((error as InstagramApiError).message).toBe(message);
      expect((error as InstagramApiError).statusCode).toBe(502);
    });

    it('defaults the token type to bearer when the answer omits it', async () => {
      mockGet.mockResolvedValueOnce({ data: { access_token: 'fresh', expires_in: 100 } });
      await expect(new InstagramService().refreshLongLivedToken('old-tok')).resolves.toEqual({
        accessToken: 'fresh', tokenType: 'bearer', expiresIn: 100,
      });
    });
  });

  describe('getProfile', () => {
    it('returns profile data', async () => {
      mockGet.mockResolvedValueOnce({
        data: {
          id: 'ig-1',
          username: 'testuser',
          name: 'Test User',
          profile_picture_url: 'https://example.com/pic.jpg',
          followers_count: 500,
          media_count: 42,
        },
      });

      const service = new InstagramService();
      const profile = await service.getProfile('token');

      expect(profile).toEqual({
        userdId: 'ig-1',
        username: 'testuser',
        name: 'Test User',
        profilePictureUrl: 'https://example.com/pic.jpg',
        followersCount: 500,
        mediaCount: 42,
      });
    });

    it('keeps the app-scoped id even when user_id is present', async () => {
      mockGet.mockResolvedValueOnce({
        data: { id: 'ig-app-scoped', user_id: 'ig-professional', username: 'u' },
      });

      const service = new InstagramService();
      const profile = await service.getProfile('token');
      expect(profile.userdId).toBe('ig-app-scoped');
    });

    it('defaults username to instagram_user', async () => {
      mockGet.mockResolvedValueOnce({ data: { id: '1' } });

      const service = new InstagramService();
      const profile = await service.getProfile('token');
      expect(profile.username).toBe('instagram_user');
    });

    it('throws InstagramApiError on failure', async () => {
      const axiosError = Object.assign(new Error('Network'), {
        isAxiosError: true,
        response: { status: 500, data: { error_message: 'Server error' } },
      });
      mockGet.mockRejectedValueOnce(axiosError);

      const service = new InstagramService();
      await expect(service.getProfile('token')).rejects.toThrow(InstagramApiError);
    });

    it('requests the username, name and picture fields with the access_token', async () => {
      mockGet.mockResolvedValueOnce({ data: { id: '1', username: 'u' } });

      const service = new InstagramService();
      await service.getProfile('my-token');

      expect(mockGet).toHaveBeenCalledWith(
        expect.stringContaining('/v23.0/me'),
        expect.objectContaining({
          params: {
            fields: 'id,username,name,profile_picture_url,followers_count,media_count',
            access_token: 'my-token',
          },
        }),
      );
    });
  });

  describe('publishMedia', () => {
    describe('IMAGE', () => {
      it('creates container, waits (FINISHED), publishes, returns permalink', async () => {
        mockPost
          .mockResolvedValueOnce({ data: { id: 'container-1' } })
          .mockResolvedValueOnce({ data: { id: 'post-1' } });
        mockGet
          .mockResolvedValueOnce({ data: { status_code: 'FINISHED' } })
          .mockResolvedValueOnce({ data: { permalink: 'https://ig.com/p/abc' } });

        const service = new InstagramService();
        const result = await service.publishMedia(
          'ig-user',
          'access-token',
          'Nice photo',
          'https://example.com/img.jpg',
          false,
        );

        expect(result).toEqual({
          mediaId: 'container-1',
          postId: 'post-1',
          permalink: 'https://ig.com/p/abc',
        });
      });

      it('creates container with image_url (not video_url)', async () => {
        mockPost
          .mockResolvedValueOnce({ data: { id: 'c1' } })
          .mockResolvedValueOnce({ data: { id: 'p1' } });
        mockGet
          .mockResolvedValueOnce({ data: { status_code: 'FINISHED' } })
          .mockResolvedValueOnce({ data: { permalink: 'https://ig.com/p/x' } });

        const service = new InstagramService();
        await service.publishMedia('user', 'tok', 'cap', 'https://example.com/img.jpg', false);

        expect(mockPost).toHaveBeenCalledWith(
          expect.stringContaining('/media'),
          null,
          expect.objectContaining({
            params: expect.objectContaining({ image_url: 'https://example.com/img.jpg' }),
          }),
        );
      });
    });

    describe('VIDEO', () => {
      it('creates container, polls until FINISHED, publishes, returns permalink', async () => {
        mockPost
          .mockResolvedValueOnce({ data: { id: 'vc-1' } })
          .mockResolvedValueOnce({ data: { id: 'vp-1' } });
        mockGet
          .mockResolvedValueOnce({ data: { status_code: 'PROCESSING' } })
          .mockResolvedValueOnce({ data: { status_code: 'FINISHED' } })
          .mockResolvedValueOnce({ data: { permalink: 'https://ig.com/p/vid' } });

        const service = new InstagramService();
        const result = await service.publishMedia(
          'ig-user',
          'access-token',
          'My reel',
          'https://example.com/vid.mp4',
          true,
        );

        expect(result).toEqual({
          mediaId: 'vc-1',
          postId: 'vp-1',
          permalink: 'https://ig.com/p/vid',
        });
      });

      it('creates container with media_type=REELS and video_url', async () => {
        mockPost
          .mockResolvedValueOnce({ data: { id: 'c1' } })
          .mockResolvedValueOnce({ data: { id: 'p1' } });
        mockGet
          .mockResolvedValueOnce({ data: { status_code: 'FINISHED' } })
          .mockResolvedValueOnce({ data: {} });

        const service = new InstagramService();
        await service.publishMedia('user', 'tok', 'cap', 'https://example.com/vid.mp4', true);

        expect(mockPost).toHaveBeenCalledWith(
          expect.stringContaining('/media'),
          null,
          expect.objectContaining({
            params: expect.objectContaining({ media_type: 'REELS', video_url: 'https://example.com/vid.mp4' }),
          }),
        );
      });

      it('labels the reel as AI-generated only when aiLabel is set', async () => {
        mockPost
          .mockResolvedValueOnce({ data: { id: 'c1' } })
          .mockResolvedValueOnce({ data: { id: 'p1' } });
        mockGet
          .mockResolvedValueOnce({ data: { status_code: 'FINISHED' } })
          .mockResolvedValueOnce({ data: {} });

        const service = new InstagramService();
        await service.publishMedia('user', 'tok', 'cap', 'https://example.com/vid.mp4', true, true);

        expect(mockPost).toHaveBeenCalledWith(
          expect.stringContaining('/media'),
          null,
          expect.objectContaining({
            params: expect.objectContaining({ is_ai_generated: true }),
          }),
        );

        mockPost.mockClear();
        mockPost
          .mockResolvedValueOnce({ data: { id: 'c2' } })
          .mockResolvedValueOnce({ data: { id: 'p2' } });
        mockGet
          .mockResolvedValueOnce({ data: { status_code: 'FINISHED' } })
          .mockResolvedValueOnce({ data: {} });

        await service.publishMedia('user', 'tok', 'cap', 'https://example.com/vid.mp4', true, false);

        const params = (mockPost.mock.calls[0]?.[2] as { params?: Record<string, unknown> }).params ?? {};
        expect(params).not.toHaveProperty('is_ai_generated');
      });

      it('throws InstagramApiError when container status is ERROR', async () => {
        mockPost.mockResolvedValueOnce({ data: { id: 'err-container' } });
        mockGet.mockResolvedValueOnce({ data: { status_code: 'ERROR' } });

        const service = new InstagramService();
        const error = await service
          .publishMedia('user', 'tok', 'cap', 'https://example.com/vid.mp4', true)
          .catch((caught: unknown) => caught);
        expect(error).toMatchObject({ name: 'InstagramApiError', statusCode: 400, remoteTerminal: true });
      });

      it('treats an EXPIRED container as terminal without polling again', async () => {
        mockPost.mockResolvedValueOnce({ data: { id: 'expired-container' } });
        mockGet.mockResolvedValueOnce({ data: { status_code: 'EXPIRED' } });

        const service = new InstagramService();
        const error = await service
          .publishMedia('user', 'tok', 'cap', 'https://example.com/vid.mp4', true)
          .catch((caught: unknown) => caught);
        expect(error).toMatchObject({ name: 'InstagramApiError', statusCode: 400, remoteTerminal: true });
        expect(mockGet).toHaveBeenCalledTimes(1);
      });
    });

    describe('permalink fallback', () => {
      it('returns undefined permalink when GET fails', async () => {
        mockPost
          .mockResolvedValueOnce({ data: { id: 'c1' } })
          .mockResolvedValueOnce({ data: { id: 'p1' } });
        mockGet
          .mockResolvedValueOnce({ data: { status_code: 'FINISHED' } })
          .mockRejectedValueOnce(new Error('permalink fail'));

        const service = new InstagramService();
        const result = await service.publishMedia(
          'user', 'tok', 'cap', 'https://example.com/img.jpg', false,
        );

        expect(result.postId).toBe('p1');
        expect(result.permalink).toBeUndefined();
      });
    });

    describe('error handling', () => {
      it('throws InstagramApiError on publish failure', async () => {
        const axiosError = Object.assign(new Error('Publish failed'), {
          isAxiosError: true,
          response: { status: 400, data: { error_message: 'Bad request' } },
        });
        mockPost.mockRejectedValueOnce(axiosError);

        const service = new InstagramService();
        await expect(
          service.publishMedia('user', 'tok', 'cap', 'https://example.com/img.jpg', false),
        ).rejects.toThrow(InstagramApiError);
      });
    });
  });

  describe('waitForContainer', () => {
    it('throws after maxAttempts when status never finishes', async () => {
      vi.useFakeTimers();
      mockPost
        .mockResolvedValueOnce({ data: { id: 'c1' } })
        .mockResolvedValueOnce({ data: { id: 'p1' } });

      mockGet.mockResolvedValue({ data: { status_code: 'PROCESSING' } });

      const service = new InstagramService();

      const pending = expect(
        service.publishMedia('user', 'tok', 'cap', 'https://example.com/img.jpg', false),
      ).rejects.toThrow();

      await vi.advanceTimersByTimeAsync(30 * 30 * 2000 + 1000);

      await pending;
    });
  });

  describe('getMediaInsights', () => {
    it('requests the media insights and maps metric name to value', async () => {
      mockGet.mockResolvedValueOnce({
        data: {
          data: [
            { name: 'views', values: [{ value: 1200 }] },
            { name: 'likes', total_value: { value: 80 } },
            { name: 'saved', values: [{ value: 'x' }] },
            { values: [{ value: 3 }] },
          ],
        },
      });
      const service = new InstagramService();
      const insights = await service.getMediaInsights('media-9', 'token-1');

      expect(insights).toEqual({ views: 1200, likes: 80 });
      expect(mockGet).toHaveBeenCalledWith(
        `https://graph.instagram.com/${InstagramService.getApiVersion()}/media-9/insights`,
        { params: { metric: 'views,likes,comments,saved', access_token: 'token-1' }, timeout: 15_000 },
      );
    });

    it('returns an empty map for a body without a data array', async () => {
      mockGet.mockResolvedValueOnce({ data: {} });
      await expect(new InstagramService().getMediaInsights('m', 't')).resolves.toEqual({});
    });

    it('throws InstagramApiError carrying the HTTP status and Meta code', async () => {
      const axiosError = Object.assign(new Error('Request failed with status code 400'), {
        isAxiosError: true,
        response: {
          status: 400,
          data: {
            error: {
              message: 'Error validating access token: The session has been invalidated',
              type: 'OAuthException',
              code: 190,
              fbtrace_id: 'trace-190',
            },
          },
        },
      });
      mockGet.mockRejectedValueOnce(axiosError);
      vi.mocked(logger.error).mockClear();
      const error = await new InstagramService().getMediaInsights('m', 't').catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(InstagramApiError);
      expect((error as InstagramApiError).statusCode).toBe(400);
      expect((error as InstagramApiError).providerCode).toBe(190);
      expect((error as InstagramApiError).message).toContain('Error validating access token');
      expect(logger.error).not.toHaveBeenCalled();
    });
  });

  describe('invocation deadline', () => {
    function signalOf(call: unknown[]): AbortSignal {
      const config = call[1] as { signal?: AbortSignal } | undefined;
      if (!(config?.signal instanceof AbortSignal)) throw new Error('the request carried no signal');
      return config.signal;
    }

    it('aborts the insights request when the call deadline expires', async () => {
      mockGet.mockResolvedValueOnce({ data: { data: [] } });
      const call = new AbortController();
      await new InstagramService().getMediaInsights('media-9', 'token-1', call.signal);

      const signal = signalOf(mockGet.mock.calls[0] as unknown[]);
      expect(signal.aborted).toBe(false);
      call.abort();
      expect(signal.aborted).toBe(true);
    });

    it('aborts the token refresh when the call deadline expires', async () => {
      mockGet.mockResolvedValueOnce({ data: { access_token: 'fresh', token_type: 'bearer', expires_in: 5184000 } });
      const call = new AbortController();
      await new InstagramService().refreshLongLivedToken('old-tok', call.signal);

      const signal = signalOf(mockGet.mock.calls[0] as unknown[]);
      call.abort();
      expect(signal.aborted).toBe(true);
    });

    it('keeps the per-request timeout when no call deadline is given', async () => {
      mockGet.mockResolvedValueOnce({ data: { access_token: 'fresh', token_type: 'bearer', expires_in: 5184000 } });
      await new InstagramService().refreshLongLivedToken('old-tok');
      expect(mockGet.mock.calls[0]?.[1]).not.toHaveProperty('signal');
    });

    it('aborts the profile read when the call deadline expires', async () => {
      mockGet.mockResolvedValueOnce({ data: { id: 'ig-1', username: 'europa' } });
      const call = new AbortController();
      await new InstagramService().getProfile('token-1', call.signal);

      const signal = signalOf(mockGet.mock.calls[0] as unknown[]);
      call.abort();
      expect(signal.aborted).toBe(true);
    });

    it('aborts the code exchange fetch when the call deadline expires', async () => {
      mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'short', user_id: 7 }), { status: 200 }));
      mockGet.mockResolvedValueOnce({ data: { access_token: 'long', token_type: 'bearer', expires_in: 60 } });
      const call = new AbortController();
      await new InstagramService().exchangeCodeForLongLivedToken('code-1', call.signal);

      const fetchSignal = (mockFetch.mock.calls[0]?.[1] as { signal?: AbortSignal } | undefined)?.signal;
      if (!(fetchSignal instanceof AbortSignal)) throw new Error('the token exchange carried no signal');
      expect(signalOf(mockGet.mock.calls[0] as unknown[]).aborted).toBe(false);
      call.abort();
      expect(fetchSignal.aborted).toBe(true);
      expect(signalOf(mockGet.mock.calls[0] as unknown[]).aborted).toBe(true);
    });
  });
});
