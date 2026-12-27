import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockAgentInstance = {
  login: vi.fn(),
  session: { did: 'did:plc:test123', handle: 'test.bsky.social' },
  app: {
    bsky: {
      video: {
        getJobStatus: vi.fn(),
      },
    },
  },
  com: {
    atproto: {
      server: {
        getServiceAuth: vi.fn(),
      },
    },
  },
  post: vi.fn(),
};

vi.mock('@atproto/api', () => {
  const AtpAgent = vi.fn(function () {
    return mockAgentInstance;
  });
  return { AtpAgent };
});

import {
  countBlueskyGraphemes,
  truncateBlueskyCaption,
  BLUESKY_CAPTION_MAX_GRAPHEMES,
  BLUESKY_VIDEO_MAX_BYTES,
  BLUESKY_VIDEO_MAX_SECONDS,
  validateVideoForBluesky,
  loginToBluesky,
  loginToBlueskySession,
  pdsHostFromDidDoc,
} from '@/lib/bluesky';

const PDS_HOST = 'pds.example.host.bsky.network';
const DID_DOC = {
  service: [
    {
      id: '#atproto_pds',
      type: 'AtprotoPersonalDataServer',
      serviceEndpoint: `https://${PDS_HOST}`,
    },
  ],
};

describe('bluesky — limites', () => {
  it('exposes documented limit constants', () => {
    expect(BLUESKY_CAPTION_MAX_GRAPHEMES).toBe(300);
    expect(BLUESKY_VIDEO_MAX_BYTES).toBe(100_000_000);
    expect(BLUESKY_VIDEO_MAX_SECONDS).toBe(180);
  });
});

describe('countBlueskyGraphemes / truncateBlueskyCaption', () => {
  it('counts plain text as graphemes', () => {
    expect(countBlueskyGraphemes('abc')).toBe(3);
  });

  it('a composed emoji counts as 1 grapheme', () => {
    const zwj = String.fromCodePoint(0x200d);
    const family = [0x1f468, 0x1f469, 0x1f467, 0x1f466]
      .map((cp) => String.fromCodePoint(cp))
      .join(zwj);
    expect(countBlueskyGraphemes(family)).toBe(1);
    expect(countBlueskyGraphemes('🇧🇷')).toBe(1);
    expect(countBlueskyGraphemes('ok👍')).toBe(3);
  });

  it('does not truncate a caption within the limit', () => {
    const caption = 'a'.repeat(300);
    expect(truncateBlueskyCaption(caption)).toBe(caption);
    expect(truncateBlueskyCaption('curta')).toBe('curta');
  });

  it('truncates captions above 300 graphemes with an ellipsis', () => {
    const caption = 'a'.repeat(320);
    const result = truncateBlueskyCaption(caption);
    expect(countBlueskyGraphemes(result)).toBe(300);
    expect(result.endsWith('…')).toBe(true);
  });

  it('truncation is safe with an emoji at the cut point', () => {
    const caption = 'a'.repeat(298) + '👍👍👍';
    const result = truncateBlueskyCaption(caption);
    expect(countBlueskyGraphemes(result)).toBe(300);
  });
});

describe('validateVideoForBluesky', () => {
  it('aceita mp4 dentro dos limites', () => {
    expect(
      validateVideoForBluesky({ sizeBytes: 50_000_000, durationSeconds: 120, mimeType: 'video/mp4' }),
    ).toEqual({ ok: true });
  });

  it('rejects non-mp4 formats', () => {
    const result = validateVideoForBluesky({ sizeBytes: 1000, durationSeconds: 10, mimeType: 'video/webm' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('MP4');
  });

  it('rejects videos above 100MB', () => {
    const result = validateVideoForBluesky({ sizeBytes: 100_000_001, durationSeconds: 10, mimeType: 'video/mp4' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('100');
  });

  it('rejects videos above 180s', () => {
    const result = validateVideoForBluesky({ sizeBytes: 1000, durationSeconds: 181, mimeType: 'video/mp4' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('3 min');
  });
});

describe('loginToBluesky', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns did and handle on success', async () => {
    mockAgentInstance.login.mockResolvedValueOnce({
      success: true,
      data: {
        did: 'did:plc:abc',
        handle: 'eu.bsky.social',
        accessJwt: 'jwt-1',
        emailConfirmed: true,
        didDoc: DID_DOC,
      },
    });
    const result = await loginToBluesky('eu.bsky.social', 'app-pass-1');
    expect(result).toEqual({ did: 'did:plc:abc', handle: 'eu.bsky.social' });
    expect(mockAgentInstance.login).toHaveBeenCalledWith({
      identifier: 'eu.bsky.social',
      password: 'app-pass-1',
    });
  });

  it('loginToBlueskySession returns the PDS host and emailConfirmed from didDoc', async () => {
    mockAgentInstance.login.mockResolvedValueOnce({
      success: true,
      data: {
        did: 'did:plc:abc',
        handle: 'eu.bsky.social',
        accessJwt: 'jwt-1',
        emailConfirmed: false,
        didDoc: DID_DOC,
      },
    });
    const result = await loginToBlueskySession('eu.bsky.social', 'app-pass-1');
    expect(result.pdsHost).toBe(PDS_HOST);
    expect(result.emailConfirmed).toBe(false);
    expect(result.did).toBe('did:plc:abc');
    expect(result.accessJwt).toBe('jwt-1');
  });

  it('loginToBlueskySession fails when didDoc has no PDS', async () => {
    mockAgentInstance.login.mockResolvedValueOnce({
      success: true,
      data: {
        did: 'did:plc:abc',
        handle: 'eu.bsky.social',
        accessJwt: 'jwt-1',
        emailConfirmed: true,
        didDoc: { service: [] },
      },
    });
    await expect(loginToBlueskySession('eu.bsky.social', 'app-pass-1')).rejects.toMatchObject({
      name: 'BlueskyError',
    });
  });

  it('loginToBlueskySession falls back to the input handle and undefined emailConfirmed when the login data omits both', async () => {
    mockAgentInstance.login.mockResolvedValueOnce({
      success: true,
      data: {
        did: 'did:plc:abc',
        accessJwt: 'jwt-1',
        didDoc: DID_DOC,
      },
    });
    const result = await loginToBlueskySession('eu.bsky.social', 'app-pass-1');
    expect(result.handle).toBe('eu.bsky.social');
    expect(result.emailConfirmed).toBe(undefined);
    expect(result.pdsHost).toBe(PDS_HOST);
  });

  it('an XRPC login failure keeps status and scrubbed detail, with a fixed message', async () => {
    mockAgentInstance.login.mockRejectedValueOnce(
      Object.assign(new Error('boom token=super-secret'), { status: 500, error: 'InternalServerError' }),
    );
    const error = await loginToBlueskySession('eu.bsky.social', 'app-pass-1').catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      name: 'BlueskyError',
      code: 'unknown',
      message: 'Bluesky login failed.',
      status: 500,
      detail: 'login: HTTP 500 InternalServerError: boom token=[redacted]',
    });
  });

  it('an XRPC credential failure stays invalid_credentials and keeps status and detail', async () => {
    mockAgentInstance.login.mockRejectedValueOnce(
      Object.assign(new Error('Invalid identifier or password'), { status: 401, error: 'AuthenticationRequired' }),
    );
    const error = await loginToBlueskySession('eu.bsky.social', 'app-pass-1').catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      name: 'BlueskyError',
      code: 'invalid_credentials',
      message: 'Invalid Bluesky handle or app password.',
      status: 401,
      detail: 'login: HTTP 401 AuthenticationRequired: Invalid identifier or password',
    });
  });

  it('a login failure without an HTTP status keeps the scrubbed message in detail only', async () => {
    mockAgentInstance.login.mockRejectedValueOnce(new Error('socket hang up'));
    const error = await loginToBlueskySession('eu.bsky.social', 'app-pass-1').catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      name: 'BlueskyError',
      code: 'unknown',
      message: 'Bluesky login failed.',
      detail: 'login: socket hang up',
    });
    expect((error as { status?: unknown }).status).toBeUndefined();
  });

  it('a credential error becomes BlueskyError without leaking the password', async () => {
    mockAgentInstance.login.mockRejectedValueOnce(new Error('Invalid identifier or password'));
    await expect(loginToBluesky('errado.bsky.social', 'senha-secreta')).rejects.toMatchObject({
      name: 'BlueskyError',
    });
    try {
      await loginToBluesky('errado.bsky.social', 'senha-secreta');
    } catch (error) {
      expect((error as Error).message).not.toContain('senha-secreta');
    }
  });
});

describe('pdsHostFromDidDoc', () => {
  it('returns null for a non-object didDoc', () => {
    expect(pdsHostFromDidDoc(null)).toBe(null);
    expect(pdsHostFromDidDoc('did-doc')).toBe(null);
    expect(pdsHostFromDidDoc(42)).toBe(null);
  });

  it('returns null when the service list is missing or not an array', () => {
    expect(pdsHostFromDidDoc({})).toBe(null);
    expect(pdsHostFromDidDoc({ service: 'https://pds.example' })).toBe(null);
  });

  it('skips non-PDS and malformed service entries and returns the PDS host', () => {
    expect(
      pdsHostFromDidDoc({
        service: [
          null,
          'not-an-entry',
          { id: '#other', serviceEndpoint: 'https://other.example' },
          { id: '#atproto_pds', serviceEndpoint: 123 },
          { id: '#atproto_pds', serviceEndpoint: `https://${PDS_HOST}` },
        ],
      }),
    ).toBe(PDS_HOST);
  });

  it('returns null for an unparseable PDS endpoint', () => {
    expect(
      pdsHostFromDidDoc({
        service: [{ id: '#atproto_pds', serviceEndpoint: 'not a url' }],
      }),
    ).toBe(null);
  });

  it('returns null when the PDS endpoint has an empty hostname', () => {
    expect(
      pdsHostFromDidDoc({
        service: [{ id: '#atproto_pds', serviceEndpoint: 'about:blank' }],
      }),
    ).toBe(null);
  });
});
