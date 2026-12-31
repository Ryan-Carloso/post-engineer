import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PrivateKey } from '@hiveio/dhive';
import {
  createThreespeakUploadToken,
  extractHashtags,
  fetchThreespeakProfile,
  linkThreespeakHivePost,
  loginToThreespeak,
  parseMp4DurationSeconds,
  publishThreespeakUploadedVideo,
  ThreespeakError,
  threespeakWatchUrl,
} from '@/lib/threespeak';

const POSTING_KEY = PrivateKey.fromSeed('threespeak-test-seed');
const POSTING_PUBLIC_KEY = POSTING_KEY.createPublic().toString();
const EMBED_BASE = 'https://embed.test';
const EMBED_URL = 'https://play.3speak.tv/embed?v=alice/abc12345';
const GLOBAL_PROPS = {
  head_block_number: 123456,
  head_block_id: `0001e240${'ab'.repeat(16)}`,
  time: '2026-12-20T12:00:00',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function mockFetch(calls: Array<(url: string, init?: RequestInit) => Response | Promise<Response>>): typeof fetch {
  const queue = [...calls];
  return (async (url: string, init?: RequestInit) => {
    const next = queue.shift();
    if (next === undefined) throw new Error(`unexpected fetch: ${url}`);
    return next(url, init);
  }) as typeof fetch;
}

function rpcRequest(init?: RequestInit): { method: string; params: unknown[] } {
  return JSON.parse(String(init?.body)) as { method: string; params: unknown[] };
}

function accountWithPostingKeys(keys: unknown[], weightThreshold: unknown = 1): Record<string, unknown> {
  return {
    name: 'alice',
    posting: {
      weight_threshold: weightThreshold,
      account_auths: [['threespeak', 1]],
      key_auths: keys,
    },
  };
}

function mp4Buffer(timescale: number, duration: number, version = 0): Buffer {
  const ftyp = Buffer.alloc(24);
  ftyp.writeUInt32BE(24, 0);
  ftyp.write('ftyp', 4, 'latin1');
  ftyp.write('isom', 8, 'latin1');
  const mvhdSize = version === 0 ? 32 : 44;
  const mvhd = Buffer.alloc(mvhdSize);
  mvhd.writeUInt32BE(mvhdSize, 0);
  mvhd.write('mvhd', 4, 'latin1');
  mvhd.writeUInt8(version, 8);
  if (version === 0) {
    mvhd.writeUInt32BE(timescale, 12 + 8);
    mvhd.writeUInt32BE(duration, 16 + 8);
  } else {
    mvhd.writeUInt32BE(timescale, 20 + 8);
    mvhd.writeBigUInt64BE(BigInt(duration), 24 + 8);
  }
  const moovSize = 8 + mvhdSize;
  const moov = Buffer.alloc(moovSize);
  moov.writeUInt32BE(moovSize, 0);
  moov.write('moov', 4, 'latin1');
  mvhd.copy(moov, 8);
  return Buffer.concat([ftyp, moov]);
}

function publishFetch(options: {
  broadcastError?: unknown;
  contentError?: unknown;
  existingPost?: boolean;
  linkStatus?: number;
  linkFailure?: boolean;
  linkErrorBody?: string;
} = {}):
  { fetchFn: typeof fetch; broadcast: () => Record<string, unknown> | null; link: () => Record<string, unknown> | null } {
  let broadcastBody: Record<string, unknown> | null = null;
  let linkBody: Record<string, unknown> | null = null;
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if (new URL(url).origin === EMBED_BASE) {
      linkBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (options.linkFailure === true) throw new Error('link down');
      if (options.linkErrorBody !== undefined) return new Response(options.linkErrorBody, { status: options.linkStatus ?? 500 });
      return jsonResponse({ success: true }, options.linkStatus ?? 200);
    }
    const request = rpcRequest(init);
    if (request.method === 'condenser_api.get_content') {
      expect(request.params).toEqual(['alice', 'abc12345']);
      if (options.contentError !== undefined) {
        return jsonResponse({ jsonrpc: '2.0', id: 1, error: options.contentError });
      }
      const result = options.existingPost === true
        ? { author: 'alice', permlink: 'abc12345' }
        : { author: '', permlink: '' };
      return jsonResponse({ jsonrpc: '2.0', id: 1, result });
    }
    if (request.method === 'condenser_api.get_dynamic_global_properties') {
      return jsonResponse({ jsonrpc: '2.0', id: 1, result: GLOBAL_PROPS });
    }
    expect(request.method).toBe('condenser_api.broadcast_transaction');
    const signed = request.params[0] as Record<string, unknown>;
    broadcastBody = signed;
    if (options.broadcastError !== undefined) {
      return jsonResponse({ jsonrpc: '2.0', id: 1, error: options.broadcastError });
    }
    return jsonResponse({ jsonrpc: '2.0', id: 1, result: { id: 'trx-1', block_num: 1 } });
  }) as typeof fetch;
  return {
    fetchFn,
    broadcast: () => broadcastBody,
    link: () => linkBody,
  };
}

function publishInput(overrides: Partial<Parameters<typeof publishThreespeakUploadedVideo>[0]> = {}) {
  return {
    username: 'Alice',
    postingKey: POSTING_KEY.toString(),
    embedPermlink: 'abc12345',
    embedUrl: EMBED_URL,
    duration: 45,
    caption: 'My first video #hive #Hive\nmore text',
    ...overrides,
  };
}

describe('loginToThreespeak', () => {
  it('validates the posting key against the account posting authority on chain', async () => {
    const fetchFn = mockFetch([
      (url, init) => {
        expect(url).toBe('https://api.hive.blog');
        expect(init?.method).toBe('POST');
        const request = rpcRequest(init);
        expect(request.method).toBe('condenser_api.get_accounts');
        expect(request.params).toEqual([['alice']]);
        return jsonResponse({
          jsonrpc: '2.0',
          id: 1,
          result: [accountWithPostingKeys([[POSTING_PUBLIC_KEY, 1]])],
        });
      },
    ]);
    const session = await loginToThreespeak('Alice', ` ${POSTING_KEY.toString()} `, fetchFn);
    expect(session).toEqual({ username: 'alice', accessToken: POSTING_KEY.toString() });
  });

  it('rejects a malformed posting key without calling Hive', async () => {
    const fetchFn = vi.fn() as unknown as typeof fetch;
    await expect(loginToThreespeak('alice', 'not-a-wif', fetchFn)).rejects.toMatchObject({
      name: 'ThreespeakError',
      code: 'invalid_credentials',
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('rejects a malformed Hive username without calling Hive', async () => {
    const fetchFn = vi.fn() as unknown as typeof fetch;
    await expect(loginToThreespeak('Alice!', POSTING_KEY.toString(), fetchFn)).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('maps an unknown username to invalid_credentials', async () => {
    const fetchFn = mockFetch([
      () => jsonResponse({ jsonrpc: '2.0', id: 1, result: [] }),
    ]);
    await expect(loginToThreespeak('alice', POSTING_KEY.toString(), fetchFn)).rejects.toMatchObject({
      code: 'invalid_credentials',
      message: 'Unknown Hive username.',
    });
  });

  it('rejects a posting key that is not in the account posting authority', async () => {
    const otherKey = PrivateKey.fromSeed('someone-else').createPublic().toString();
    const fetchFn = mockFetch([
      () => jsonResponse({ jsonrpc: '2.0', id: 1, result: [accountWithPostingKeys([[otherKey, 1]])] }),
    ]);
    await expect(loginToThreespeak('alice', POSTING_KEY.toString(), fetchFn)).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
  });

  it('ignores a matching key with zero weight', async () => {
    const fetchFn = mockFetch([
      () => jsonResponse({ jsonrpc: '2.0', id: 1, result: [accountWithPostingKeys([[POSTING_PUBLIC_KEY, 0]])] }),
    ]);
    await expect(loginToThreespeak('alice', POSTING_KEY.toString(), fetchFn)).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
  });

  it('rejects a matching key whose weight is below the posting threshold', async () => {
    const fetchFn = mockFetch([
      () => jsonResponse({ jsonrpc: '2.0', id: 1, result: [accountWithPostingKeys([[POSTING_PUBLIC_KEY, 1]], 2)] }),
    ]);
    await expect(loginToThreespeak('alice', POSTING_KEY.toString(), fetchFn)).rejects.toMatchObject({
      code: 'invalid_credentials',
      message: 'Hive posting key is not authorized for this account.',
    });
  });

  it('accepts a matching key whose weight meets the posting threshold', async () => {
    const fetchFn = mockFetch([
      () => jsonResponse({ jsonrpc: '2.0', id: 1, result: [accountWithPostingKeys([[POSTING_PUBLIC_KEY, 2]], 2)] }),
    ]);
    await expect(loginToThreespeak('alice', POSTING_KEY.toString(), fetchFn)).resolves.toMatchObject({
      username: 'alice',
    });
  });

  it('rejects when the posting authority has no usable weight threshold', async () => {
    const fetchFn = mockFetch([
      () => jsonResponse({
        jsonrpc: '2.0',
        id: 1,
        result: [accountWithPostingKeys([[POSTING_PUBLIC_KEY, 1]], null)],
      }),
    ]);
    await expect(loginToThreespeak('alice', POSTING_KEY.toString(), fetchFn)).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
  });

  it('fails over to the next Hive node when one is unavailable', async () => {
    const urls: string[] = [];
    const fetchFn = mockFetch([
      (url) => {
        urls.push(url);
        return new Response('down', { status: 503 });
      },
      (url) => {
        urls.push(url);
        return jsonResponse({
          jsonrpc: '2.0',
          id: 1,
          result: [accountWithPostingKeys([[POSTING_PUBLIC_KEY, 1]])],
        });
      },
    ]);
    await expect(loginToThreespeak('alice', POSTING_KEY.toString(), fetchFn)).resolves.toMatchObject({ username: 'alice' });
    expect(urls).toEqual(['https://api.hive.blog', 'https://api.deathwing.me']);
  });

  it('maps all failed Hive nodes to login_failed', async () => {
    const fetchFn = mockFetch([
      () => new Response('down', { status: 503 }),
      () => new Response('down', { status: 503 }),
      () => new Response('down', { status: 503 }),
    ]);
    await expect(loginToThreespeak('alice', POSTING_KEY.toString(), fetchFn)).rejects.toMatchObject({
      code: 'login_failed',
      message: 'Hive credential check failed.',
      status: 503,
    });
  });

  it('maps a Hive JSON-RPC error to login_failed', async () => {
    const fetchFn = mockFetch([
      () => jsonResponse({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'node exploded' } }),
    ]);
    await expect(loginToThreespeak('alice', POSTING_KEY.toString(), fetchFn)).rejects.toMatchObject({
      code: 'login_failed',
      message: 'Hive credential check failed.',
      cause: expect.objectContaining({ message: 'node exploded' }),
    });
  });

  it('maps an unexpected account response to login_failed', async () => {
    const fetchFn = mockFetch([
      () => jsonResponse({ jsonrpc: '2.0', id: 1, result: null }),
    ]);
    await expect(loginToThreespeak('alice', POSTING_KEY.toString(), fetchFn)).rejects.toMatchObject({
      code: 'login_failed',
    });
  });

  it('maps network failures on every node to login_failed', async () => {
    const fetchFn = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await expect(loginToThreespeak('alice', POSTING_KEY.toString(), fetchFn)).rejects.toMatchObject({
      code: 'login_failed',
    });
  });

  it('carries the invocation deadline on the Hive RPC request', async () => {
    const signals: AbortSignal[] = [];
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      if (init?.signal instanceof AbortSignal) signals.push(init.signal);
      return jsonResponse({
        jsonrpc: '2.0',
        id: 1,
        result: [accountWithPostingKeys([[POSTING_PUBLIC_KEY, 1]])],
      });
    }) as typeof fetch;
    const call = new AbortController();
    await loginToThreespeak('alice', POSTING_KEY.toString(), fetchFn, call.signal);
    call.abort();
    expect(signals.length).toBeGreaterThan(0);
    for (const signal of signals) expect(signal.aborted).toBe(true);
  });
});

describe('parseMp4DurationSeconds', () => {
  it('reads timescale/duration from a version-0 mvhd box', () => {
    expect(parseMp4DurationSeconds(mp4Buffer(1000, 45000))).toBe(45);
  });

  it('reads timescale/duration from a version-1 mvhd box', () => {
    expect(parseMp4DurationSeconds(mp4Buffer(90000, 180000, 1))).toBe(2);
  });

  it('returns null when there is no moov box', () => {
    expect(parseMp4DurationSeconds(Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]))).toBeNull();
  });

  it('returns null for a zero timescale', () => {
    expect(parseMp4DurationSeconds(mp4Buffer(0, 45000))).toBeNull();
  });
});

describe('createThreespeakUploadToken', () => {
  beforeEach(() => {
    vi.stubEnv('THREESPEAK_EMBED_API_KEY', 'sk_test-key');
    vi.stubEnv('THREESPEAK_EMBED_API_URL', `${EMBED_BASE}/`);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('mints an upload token for the owner on the embed service', async () => {
    let body: Record<string, unknown> = {};
    const fetchFn = mockFetch([
      (url, init) => {
        expect(url).toBe(`${EMBED_BASE}/uploads/token`);
        expect(init?.method).toBe('POST');
        const headers = new Headers(init?.headers);
        expect(headers.get('X-API-Key')).toBe('sk_test-key');
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse(
          {
            success: true,
            token: 'upload-token-1',
            upload_url: `${EMBED_BASE}/uploads`,
            permlink: 'abc12345',
            embed_url: EMBED_URL,
            expires_at: '2026-12-20T12:10:00.000Z',
          },
          201,
        );
      },
    ]);
    const result = await createThreespeakUploadToken('Alice', { fetchFn });
    expect(result).toEqual({
      token: 'upload-token-1',
      uploadUrl: `${EMBED_BASE}/uploads`,
      permlink: 'abc12345',
      embedUrl: EMBED_URL,
    });
    expect(body).toEqual({ owner: 'alice', frontend_app: 'post-engineer', short: false });
  });

  it('requests a short when asked and uses the default embed host', async () => {
    vi.stubEnv('THREESPEAK_EMBED_API_URL', '');
    let url = '';
    let body: Record<string, unknown> = {};
    const fetchFn = mockFetch([
      (calledUrl, init) => {
        url = calledUrl;
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          token: 't',
          upload_url: 'https://embed2.3speak.tv/uploads',
          permlink: 'abc12345',
          embed_url: EMBED_URL,
        }, 201);
      },
    ]);
    await createThreespeakUploadToken('alice', { fetchFn, short: true });
    expect(url).toBe('https://embed2.3speak.tv/uploads/token');
    expect(body).toEqual({ owner: 'alice', frontend_app: 'post-engineer', short: true });
  });

  it('refuses to call the embed service when the API key is missing', async () => {
    vi.stubEnv('THREESPEAK_EMBED_API_KEY', '');
    const fetchFn = vi.fn() as unknown as typeof fetch;
    await expect(createThreespeakUploadToken('alice', { fetchFn })).rejects.toMatchObject({
      code: 'upload_failed',
      status: 503,
      message: expect.stringContaining('THREESPEAK_EMBED_API_KEY'),
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('surfaces the daily upload limit refusal with status 429', async () => {
    const fetchFn = mockFetch([
      () => jsonResponse(
        {
          error: 'Daily video upload limit reached',
          code: 'daily_upload_limit',
          message: 'Warm-up accounts can upload 1 video per 24 hours.',
        },
        429,
      ),
    ]);
    await expect(createThreespeakUploadToken('alice', { fetchFn })).rejects.toMatchObject({
      code: 'upload_failed',
      status: 429,
      message: '3Speak upload token failed (HTTP 429).',
    });
  });

  it('keeps the embed error body as detail when the token request fails', async () => {
    const fetchFn = mockFetch([
      () => new Response('embed storage exploded', { status: 503 }),
    ]);
    await expect(createThreespeakUploadToken('alice', { fetchFn })).rejects.toMatchObject({
      code: 'upload_failed',
      status: 503,
      detail: expect.stringContaining('embed storage exploded'),
    });
  });

  it('keeps the network failure cause as detail when the token request fails', async () => {
    const offline = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await expect(createThreespeakUploadToken('alice', { fetchFn: offline })).rejects.toMatchObject({
      code: 'upload_failed',
      detail: expect.stringContaining('fetch failed'),
    });
  });

  it('rejects an incomplete token response and a network failure', async () => {
    const incomplete = mockFetch([() => jsonResponse({ token: 'only-token' }, 201)]);
    await expect(createThreespeakUploadToken('alice', { fetchFn: incomplete })).rejects.toMatchObject({
      code: 'upload_failed',
      message: expect.stringContaining('incomplete'),
    });
    const offline = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await expect(createThreespeakUploadToken('alice', { fetchFn: offline })).rejects.toMatchObject({
      code: 'upload_failed',
      message: '3Speak upload token request failed.',
    });
  });

  it('rethrows a caller abort instead of wrapping it as an upload failure', async () => {
    const aborted = (async () => {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }) as typeof fetch;
    await expect(createThreespeakUploadToken('alice', { fetchFn: aborted })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});

describe('linkThreespeakHivePost', () => {
  beforeEach(() => {
    vi.stubEnv('THREESPEAK_EMBED_API_KEY', 'sk_test-key');
    vi.stubEnv('THREESPEAK_EMBED_API_URL', EMBED_BASE);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('posts the Hive post link with the API key', async () => {
    let body: Record<string, unknown> = {};
    const fetchFn = mockFetch([
      (url, init) => {
        expect(url).toBe(`${EMBED_BASE}/video/abc12345/hive`);
        expect(new Headers(init?.headers).get('X-API-Key')).toBe('sk_test-key');
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({ success: true });
      },
    ]);
    await linkThreespeakHivePost(
      {
        embedPermlink: 'abc12345',
        hiveAuthor: 'alice',
        hivePermlink: 'abc12345',
        hiveTitle: 'Hello',
        hiveBody: 'body',
        hiveTags: ['3speak', 'hive'],
      },
      fetchFn,
    );
    expect(body).toEqual({
      hive_author: 'alice',
      hive_permlink: 'abc12345',
      hive_title: 'Hello',
      hive_body: 'body',
      hive_tags: ['3speak', 'hive'],
    });
  });

  it('throws publish_failed when the embed service refuses the link', async () => {
    const fetchFn = mockFetch([() => new Response('nope', { status: 404 })]);
    await expect(
      linkThreespeakHivePost(
        {
          embedPermlink: 'abc12345',
          hiveAuthor: 'alice',
          hivePermlink: 'abc12345',
          hiveTitle: 'Hello',
          hiveBody: 'body',
          hiveTags: ['3speak'],
        },
        fetchFn,
      ),
    ).rejects.toMatchObject({ code: 'publish_failed', status: 404 });
  });

  it('keeps the embed error body as detail when the link request fails', async () => {
    const fetchFn = mockFetch([() => new Response('link store down', { status: 500 })]);
    await expect(
      linkThreespeakHivePost(
        {
          embedPermlink: 'abc12345',
          hiveAuthor: 'alice',
          hivePermlink: 'abc12345',
          hiveTitle: 'Hello',
          hiveBody: 'body',
          hiveTags: ['3speak'],
        },
        fetchFn,
      ),
    ).rejects.toMatchObject({
      code: 'publish_failed',
      status: 500,
      detail: expect.stringContaining('link store down'),
    });
  });

  it('rethrows a caller abort instead of wrapping it as a link failure', async () => {
    const aborted = (async () => {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }) as typeof fetch;
    await expect(
      linkThreespeakHivePost(
        {
          embedPermlink: 'abc12345',
          hiveAuthor: 'alice',
          hivePermlink: 'abc12345',
          hiveTitle: 'Hello',
          hiveBody: 'body',
          hiveTags: ['3speak'],
        },
        aborted,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('extractHashtags', () => {
  it('lowercases, dedupes, and drops the #', () => {
    expect([...extractHashtags('Hello #Hive #hive #Post-Engineer!')]).toEqual(['hive', 'post-engineer']);
  });

  it('reads many different hashtags in time that follows the length of the text', () => {
    const count = 150_000;
    const caption = Array.from({ length: count }, (_value, index) => `#tag${index}`).join(' ');
    expect([...extractHashtags(caption)]).toHaveLength(count);
  }, 3_000);

  it('hands over the first hashtag before it reads the rest of the text', () => {
    const reader = extractHashtags('#one #two #three')[Symbol.iterator]();
    expect(reader.next().value).toBe('one');
    expect(reader.next().value).toBe('two');
  });
});

describe('publishThreespeakUploadedVideo', () => {
  beforeEach(() => {
    vi.stubEnv('THREESPEAK_EMBED_API_KEY', 'sk_test-key');
    vi.stubEnv('THREESPEAK_EMBED_API_URL', EMBED_BASE);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('signs comment and comment_options with the posting key and links the embed asset', async () => {
    const { fetchFn, broadcast, link } = publishFetch();
    const result = await publishThreespeakUploadedVideo(publishInput(), fetchFn);

    expect(result).toEqual({
      videoId: 'abc12345',
      permalink: 'https://3speak.tv/watch?v=alice/abc12345',
    });

    const signed = broadcast();
    expect(signed).not.toBeNull();
    expect(Array.isArray(signed?.signatures)).toBe(true);
    expect(signed?.signatures as unknown[]).toHaveLength(1);
    expect(typeof (signed?.signatures as unknown[])[0]).toBe('string');

    const operations = signed?.operations as Array<[string, Record<string, unknown>]>;
    expect(operations.map((operation) => operation[0])).toEqual(['comment', 'comment_options']);

    const comment = operations[0]?.[1];
    expect(comment).toMatchObject({
      parent_author: '',
      parent_permlink: 'hive-181335',
      author: 'alice',
      permlink: 'abc12345',
      title: 'My first video #hive #Hive',
      body: `${EMBED_URL}\n\nMy first video #hive #Hive\nmore text`,
    });
    expect(JSON.parse(String(comment?.json_metadata))).toEqual({
      app: '3speak/embed',
      format: 'markdown',
      tags: ['hive-181335', 'hive'],
      links: [EMBED_URL],
      video: {
        platform: '3speak',
        url: EMBED_URL,
        info: {
          platform: '3speak',
          author: 'alice',
          permlink: 'abc12345',
          title: 'My first video #hive #Hive',
          duration: 45,
        },
      },
    });

    expect(operations[1]?.[1]).toMatchObject({
      author: 'alice',
      permlink: 'abc12345',
      max_accepted_payout: '1000000.000 HBD',
      percent_hbd: 10000,
      allow_votes: true,
      allow_curation_rewards: true,
      extensions: [[0, {
        beneficiaries: [
          { account: 'encoder.pay', weight: 100 },
          { account: 'threespeakfund', weight: 1000 },
        ],
      }]],
    });

    expect(link()).toEqual({
      hive_author: 'alice',
      hive_permlink: 'abc12345',
      hive_title: 'My first video #hive #Hive',
      hive_body: `${EMBED_URL}\n\nMy first video #hive #Hive\nmore text`,
      hive_tags: ['3speak', 'hive'],
    });
  });

  it('truncates the title to 200 characters and caps tags at ten', async () => {
    const tags = Array.from({ length: 12 }, (_value, index) => `#tag${index}`).join(' ');
    const caption = 'x'.repeat(260) + '\n' + tags;
    const { fetchFn, broadcast } = publishFetch();
    await publishThreespeakUploadedVideo(publishInput({ caption }), fetchFn);
    const operations = broadcast()?.operations as Array<[string, Record<string, unknown>]>;
    const comment = operations[0]?.[1];
    expect(comment?.title).toBe('x'.repeat(200));
    const metadata = JSON.parse(String(comment?.json_metadata)) as { tags: string[] };
    expect(metadata.tags).toEqual([
      'hive-181335',
      'tag0',
      'tag1',
      'tag2',
      'tag3',
      'tag4',
      'tag5',
      'tag6',
      'tag7',
      'tag8',
    ]);
  });

  it('keeps repeated and overlong hashtags out of the ten tags of a long caption', async () => {
    const caption = ['#same', '#same_', '#Same', `#${'l'.repeat(25)}`, '#---', '#other'].join(' ');
    const { fetchFn, broadcast } = publishFetch();
    await publishThreespeakUploadedVideo(publishInput({ caption }), fetchFn);
    const operations = broadcast()?.operations as Array<[string, Record<string, unknown>]>;
    const metadata = JSON.parse(String(operations[0]?.[1].json_metadata)) as { tags: string[] };
    expect(metadata.tags).toEqual(['hive-181335', 'same', 'other']);
  });

  it('normalizes hashtags with underscores into Hive tags', async () => {
    const { fetchFn, broadcast } = publishFetch();
    await publishThreespeakUploadedVideo(
      publishInput({ caption: 'Hi #under_score #Under_Score' }),
      fetchFn,
    );
    const operations = broadcast()?.operations as Array<[string, Record<string, unknown>]>;
    const metadata = JSON.parse(String(operations[0]?.[1]?.json_metadata)) as { tags: string[] };
    expect(metadata.tags).toEqual(['hive-181335', 'under-score']);
  });

  it('classifies insufficient Hive RC mana as rc_quota and keeps the scrubbed detail', async () => {
    const detail = 'payer has not enough RC mana for transaction:has_mana: Account: projeto-europa has 695741169 RC, needs 1447665818 RC. Please wait to transact or power up HIVE.';
    const { fetchFn } = publishFetch({ broadcastError: { code: -32000, message: detail } });
    await expect(publishThreespeakUploadedVideo(publishInput(), fetchFn)).rejects.toMatchObject({
      code: 'rc_quota',
      detail: expect.stringContaining('projeto-europa has 695741169 RC, needs 1447665818 RC'),
    });
  });

  it('keeps a Hive authority rejection as invalid_credentials', async () => {
    const { fetchFn } = publishFetch({
      broadcastError: { code: -32000, message: 'missing required posting authority' },
    });
    await expect(publishThreespeakUploadedVideo(publishInput(), fetchFn)).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
  });

  it('fails visibly when linking the Hive post to the embed asset fails', async () => {
    const { fetchFn, broadcast } = publishFetch({ linkStatus: 500 });
    await expect(publishThreespeakUploadedVideo(publishInput(), fetchFn)).rejects.toMatchObject({
      code: 'publish_failed',
      message: 'Hive post published but 3Speak embed link failed.',
      status: 500,
    });
    expect(broadcast()).not.toBeNull();
  });

  it('keeps the embed link error detail when wrapping a link failure', async () => {
    const { fetchFn } = publishFetch({ linkStatus: 500, linkErrorBody: 'hive link exploded' });
    await expect(publishThreespeakUploadedVideo(publishInput(), fetchFn)).rejects.toMatchObject({
      code: 'publish_failed',
      message: 'Hive post published but 3Speak embed link failed.',
      status: 500,
      detail: expect.stringContaining('hive link exploded'),
    });
  });

  it('fails visibly when the link request throws', async () => {
    const { fetchFn } = publishFetch({ linkFailure: true });
    await expect(publishThreespeakUploadedVideo(publishInput(), fetchFn)).rejects.toMatchObject({
      code: 'publish_failed',
      message: 'Hive post published but 3Speak embed link failed.',
    });
  });

  it('skips the broadcast and retries only the link when the Hive post already exists', async () => {
    const { fetchFn, broadcast, link } = publishFetch({ existingPost: true });
    await expect(publishThreespeakUploadedVideo(publishInput(), fetchFn)).resolves.toEqual({
      videoId: 'abc12345',
      permalink: 'https://3speak.tv/watch?v=alice/abc12345',
    });
    expect(broadcast()).toBeNull();
    expect(link()).toMatchObject({ hive_author: 'alice', hive_permlink: 'abc12345' });
  });

  it('broadcasts when get_content reports the post does not exist yet', async () => {
    const { fetchFn, broadcast, link } = publishFetch({
      contentError: {
        code: -32602,
        message: 'Assert Exception:Post alice/abc12345 does not exist',
        data: { name: 'assert_exception' },
      },
    });
    await expect(publishThreespeakUploadedVideo(publishInput(), fetchFn)).resolves.toEqual({
      videoId: 'abc12345',
      permalink: 'https://3speak.tv/watch?v=alice/abc12345',
    });
    expect(broadcast()).not.toBeNull();
    expect(link()).toMatchObject({ hive_author: 'alice', hive_permlink: 'abc12345' });
  });

  it('fails before broadcasting when the existing-post check errors', async () => {
    const { fetchFn, broadcast } = publishFetch({
      contentError: { code: -32000, message: 'node exploded' },
    });
    await expect(publishThreespeakUploadedVideo(publishInput(), fetchFn)).rejects.toMatchObject({
      code: 'publish_failed',
      message: 'Hive request failed.',
      detail: 'node exploded',
      cause: expect.objectContaining({ message: 'node exploded' }),
    });
    expect(broadcast()).toBeNull();
  });

  it('does not treat a does-not-exist error for another post as a missing post', async () => {
    const { fetchFn, broadcast } = publishFetch({
      contentError: {
        code: -32602,
        message: 'Assert Exception:Post alice/other999 does not exist',
        data: { name: 'assert_exception' },
      },
    });
    await expect(publishThreespeakUploadedVideo(publishInput(), fetchFn)).rejects.toMatchObject({
      code: 'publish_failed',
      message: 'Hive request failed.',
      detail: 'Assert Exception:Post alice/other999 does not exist',
    });
    expect(broadcast()).toBeNull();
  });

  it('scrubs secrets from the Hive failure detail', async () => {
    const { fetchFn, broadcast } = publishFetch({
      contentError: { code: -32000, message: 'node exploded token=super-secret-value' },
    });
    await expect(publishThreespeakUploadedVideo(publishInput(), fetchFn)).rejects.toMatchObject({
      code: 'publish_failed',
      message: 'Hive request failed.',
      detail: 'node exploded token=[redacted]',
    });
    expect(broadcast()).toBeNull();
  });

  it('maps a missing posting authority broadcast rejection to invalid_credentials', async () => {
    const { fetchFn } = publishFetch({
      broadcastError: { code: 403, message: 'missing required posting authority: alice' },
    });
    await expect(publishThreespeakUploadedVideo(publishInput(), fetchFn)).rejects.toMatchObject({
      code: 'invalid_credentials',
      message: 'Hive rejected the posting key.',
      cause: expect.objectContaining({ message: 'missing required posting authority: alice' }),
    });
  });

  it('maps other broadcast rejections to publish_failed', async () => {
    const { fetchFn } = publishFetch({
      broadcastError: { code: 500, message: 'Account does not have enough RC' },
    });
    await expect(publishThreespeakUploadedVideo(publishInput(), fetchFn)).rejects.toMatchObject({
      code: 'publish_failed',
      message: 'Hive broadcast failed.',
      cause: expect.objectContaining({ message: 'Account does not have enough RC' }),
    });
  });

  it('maps an unreachable Hive RPC to publish_failed', async () => {
    const fetchFn = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await expect(publishThreespeakUploadedVideo(publishInput(), fetchFn)).rejects.toMatchObject({
      code: 'publish_failed',
      message: 'Hive request failed.',
    });
  });

  it('rejects a malformed posting key before publishing', async () => {
    const fetchFn = vi.fn() as unknown as typeof fetch;
    await expect(
      publishThreespeakUploadedVideo(publishInput({ postingKey: 'not-a-wif' }), fetchFn),
    ).rejects.toBeInstanceOf(ThreespeakError);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('hands the invocation deadline to every network call', async () => {
    const signals: AbortSignal[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      if (init?.signal instanceof AbortSignal) signals.push(init.signal);
      const body = JSON.parse(String(init?.body)) as { method?: string };
      if (body.method === 'condenser_api.get_content') {
        return jsonResponse({ jsonrpc: '2.0', id: 1, result: { author: '', permlink: '' } });
      }
      if (body.method === 'condenser_api.get_dynamic_global_properties') {
        return jsonResponse({ jsonrpc: '2.0', id: 1, result: GLOBAL_PROPS });
      }
      if (body.method === 'condenser_api.broadcast_transaction') {
        return jsonResponse({ jsonrpc: '2.0', id: 1, result: { id: 'trx-1' } });
      }
      expect(url).toBe(`${EMBED_BASE}/video/abc12345/hive`);
      return jsonResponse({ success: true });
    }) as typeof fetch;
    const call = new AbortController();
    await publishThreespeakUploadedVideo(publishInput({ signal: call.signal }), fetchFn);
    expect(signals).toHaveLength(4);
    call.abort();
    for (const signal of signals) expect(signal.aborted).toBe(true);
  });
});

describe('threespeakWatchUrl', () => {
  it('builds the watch URL from owner and permlink', () => {
    expect(threespeakWatchUrl('alice', 'my-video')).toBe('https://3speak.tv/watch?v=alice/my-video');
  });
});

describe('fetchThreespeakProfile', () => {
  it('reads the display name and profile image from posting_json_metadata', async () => {
    const fetchFn = mockFetch([
      () => jsonResponse({
        jsonrpc: '2.0',
        id: 1,
        result: [{
          name: 'checkthefillings',
          posting_json_metadata: JSON.stringify({
            profile: {
              name: "Check The Fill'ins",
              profile_image: 'https://images.3speak.tv/images/avatar.webp',
            },
          }),
        }],
      }),
    ]);
    await expect(fetchThreespeakProfile('CheckTheFillings', fetchFn)).resolves.toEqual({
      displayName: "Check The Fill'ins",
      pictureUrl: 'https://images.3speak.tv/images/avatar.webp',
    });
  });

  it('falls back to legacy json_metadata and rejects unsafe image URLs', async () => {
    const fetchFn = mockFetch([
      () => jsonResponse({
        jsonrpc: '2.0',
        id: 1,
        result: [{
          name: 'alice',
          posting_json_metadata: 'not json',
          json_metadata: JSON.stringify({
            profile: { name: '  Alice  ', profile_image: 'javascript:alert(1)' },
          }),
        }],
      }),
    ]);
    await expect(fetchThreespeakProfile('alice', fetchFn)).resolves.toEqual({
      displayName: 'Alice',
      pictureUrl: null,
    });
  });

  it('returns nulls when the account has no metadata or is missing', async () => {
    const fetchFn = mockFetch([
      () => jsonResponse({ jsonrpc: '2.0', id: 1, result: [{ name: 'alice', posting_json_metadata: '' }] }),
    ]);
    await expect(fetchThreespeakProfile('alice', fetchFn)).resolves.toEqual({
      displayName: null,
      pictureUrl: null,
    });
    const emptyFetch = mockFetch([
      () => jsonResponse({ jsonrpc: '2.0', id: 1, result: [] }),
    ]);
    await expect(fetchThreespeakProfile('alice', emptyFetch)).resolves.toEqual({
      displayName: null,
      pictureUrl: null,
    });
  });

  it('falls back to the next Hive RPC node on HTTP failure', async () => {
    const fetchFn = mockFetch([
      () => jsonResponse({ error: 'busy' }, 503),
      () => jsonResponse({
        jsonrpc: '2.0',
        id: 1,
        result: [{ posting_json_metadata: JSON.stringify({ profile: { profile_image: 'https://images.3speak.tv/a.webp' } }) }],
      }),
    ]);
    await expect(fetchThreespeakProfile('alice', fetchFn)).resolves.toEqual({
      displayName: null,
      pictureUrl: 'https://images.3speak.tv/a.webp',
    });
  });

  it('throws login_failed when every Hive RPC node fails', async () => {
    const fetchFn = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await expect(fetchThreespeakProfile('alice', fetchFn)).rejects.toMatchObject({
      name: 'ThreespeakError',
      code: 'login_failed',
    });
  });
});
