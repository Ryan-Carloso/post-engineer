import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockServiceClient, mockTokens, mockCreateOAuth } = vi.hoisted(() => ({
  mockServiceClient: vi.fn(),
  mockTokens: vi.fn(),
  mockCreateOAuth: vi.fn(),
}));

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: mockServiceClient }));
vi.mock('@/lib/social-accounts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/social-accounts')>()),
  getSocialAccountTokens: mockTokens,
}));
vi.mock('@/lib/youtube', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/youtube')>()),
  createGoogleOAuth2Client: mockCreateOAuth,
}));
vi.mock('@/lib/logger', () => ({
  logger: { generateLogId: () => 'log-1', info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  assertEnv,
  formatReport,
  loadStoredYouTubeClient,
  main,
  parseArgs,
  PREVIEW_CHARS,
  REQUIRED_ENV,
  USAGE,
  type ProbeRuntime,
} from '../youtube-caption-probe';
import { OAuth2Client } from 'google-auth-library';
import type { CaptionProbeResult, CaptionTrack } from '@/lib/youtube-captions';

const ACCOUNT = '3f1c2b9e-8d4a-4c6b-9a1e-2b7d5c8e9f01';
const VIDEO = 'dQw4w9WgXcQ';
const VALID_KEY = Buffer.alloc(32, 7).toString('base64');
const FULL_ENV: Record<string, string> = {
  ...Object.fromEntries(REQUIRED_ENV.map((name) => [name, `value-${name}`])),
  TOKEN_ENCRYPTION_KEY: VALID_KEY,
};

const ASR: CaptionTrack = {
  id: 'asr-1',
  language: 'pt',
  trackKind: 'asr',
  status: 'serving',
  lastUpdated: '2026-12-19T10:00:00.123Z',
  isDraft: false,
};
const STANDARD: CaptionTrack = { ...ASR, id: 'std-1', trackKind: 'standard', language: 'en', isDraft: true };

beforeEach(() => {
  mockServiceClient.mockReset();
  mockTokens.mockReset();
  mockCreateOAuth.mockReset();
});

describe('youtube-caption-probe arguments', () => {
  it('reads --account, --video and --format, with srt by default', () => {
    expect(parseArgs(['--account', ACCOUNT, '--video', VIDEO])).toEqual({ account: ACCOUNT, video: VIDEO, format: 'srt' });
    expect(parseArgs(['--video', VIDEO, '--format', 'vtt', '--account', ACCOUNT])).toEqual({
      account: ACCOUNT,
      video: VIDEO,
      format: 'vtt',
    });
    expect(USAGE).toContain('--account <social account id> --video <youtube video id> [--format srt|vtt]');
  });

  it('requires both the account and the video', () => {
    expect(() => parseArgs(['--video', VIDEO])).toThrow('--account is required');
    expect(() => parseArgs(['--account', ACCOUNT])).toThrow('--video is required');
  });

  it('refuses malformed values, missing values, repeats and unknown flags', () => {
    expect(() => parseArgs(['--account', 'not-a-uuid', '--video', VIDEO])).toThrow(/social account id \(uuid\)/);
    expect(() => parseArgs(['--account', ACCOUNT, '--video', 'https://youtu.be/x'])).toThrow(/11-character YouTube video id/);
    expect(() => parseArgs(['--account', ACCOUNT, '--video', VIDEO, '--format', 'txt'])).toThrow(/--format takes srt or vtt/);
    expect(() => parseArgs(['--account', '--video', VIDEO])).toThrow('--account takes a social account id');
    expect(() => parseArgs(['--account', ACCOUNT, '--video'])).toThrow('--video takes a YouTube video id');
    expect(() => parseArgs(['--account', ACCOUNT, '--account', ACCOUNT])).toThrow('--account given twice');
    expect(() => parseArgs(['--write', 'x'])).toThrow('unknown argument --write');
    expect(() => parseArgs(['toString', 'x'])).toThrow('unknown argument toString');
  });
});

describe('youtube-caption-probe environment', () => {
  it('passes when every variable is set', () => {
    expect(() => assertEnv(FULL_ENV)).not.toThrow();
  });

  it('names every missing or blank variable', () => {
    expect(() => assertEnv({ ...FULL_ENV, TOKEN_ENCRYPTION_KEY: undefined })).toThrow(
      'missing environment variable: TOKEN_ENCRYPTION_KEY',
    );
    expect(() => assertEnv({ ...FULL_ENV, GOOGLE_CLIENT_ID: ' ', GOOGLE_REDIRECT_URI: undefined })).toThrow(
      'missing environment variables: GOOGLE_CLIENT_ID, GOOGLE_REDIRECT_URI',
    );
  });

  it('refuses a token encryption key that does not decode to 32 bytes', () => {
    expect(() => assertEnv({ ...FULL_ENV, TOKEN_ENCRYPTION_KEY: Buffer.alloc(16, 7).toString('base64') })).toThrow(
      'invalid environment variable: TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes (base64, AES-256)',
    );
    expect(() => assertEnv({ ...FULL_ENV, TOKEN_ENCRYPTION_KEY: 'value-TOKEN_ENCRYPTION_KEY' })).toThrow(
      'TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes',
    );
  });
});

describe('youtube-caption-probe report', () => {
  it('prints the tracks, the serving ASR track, the length and the first characters', () => {
    const text = `1\n00:00:00,000 --> 00:00:02,000\n${'a'.repeat(600)}`;
    const report = formatReport(VIDEO, { kind: 'ok', tracks: [STANDARD, ASR], track: ASR, format: 'vtt', text });
    expect(report).toContain(`Video ${VIDEO}`);
    expect(report).toContain('Caption tracks (2):');
    expect(report).toContain('  std-1  kind=standard  lang=en  status=serving draft  updated=2026-12-19T10:00:00.123Z');
    expect(report).toContain('  asr-1  kind=asr  lang=pt  status=serving  updated=2026-12-19T10:00:00.123Z');
    expect(report).toContain('Serving ASR track: yes (asr-1, pt)\nFormat: vtt\n');
    expect(report).toContain(`Characters: ${text.length}`);
    expect(report).toContain(`First ${PREVIEW_CHARS} characters:\n${text.slice(0, PREVIEW_CHARS)}\n`);
    expect(report).not.toContain(text);
    expect(report).toContain('Quota used: 250 units');
    expect(report).toContain('at most 30 days');
  });

  it('says when no ASR track serves yet', () => {
    expect(formatReport(VIDEO, { kind: 'not_ready', tracks: [] })).toBe(
      `Video ${VIDEO}\nCaption tracks: none\nServing ASR track: no (auto captions not ready yet, or the video has none)`,
    );
  });

  it('explains each refusal', () => {
    expect(formatReport(VIDEO, { kind: 'scope_missing' })).toContain('lacks youtube.force-ssl');
    expect(formatReport(VIDEO, { kind: 'forbidden' })).toContain('403 forbidden');
    expect(formatReport(VIDEO, { kind: 'forbidden' })).toContain('not its owner');
    const quota = formatReport(VIDEO, { kind: 'quota_exceeded' });
    expect(quota).toContain('403 quota or rate limit');
    expect(quota).not.toContain('not its owner');
    expect(formatReport(VIDEO, { kind: 'not_found' })).toContain('(404)');
  });
});

describe('youtube-caption-probe main', () => {
  function runtime(result: CaptionProbeResult) {
    const client = { id: 'client' } as never;
    const value: ProbeRuntime = {
      loadClient: vi.fn(async () => client),
      probe: vi.fn(async () => result),
    };
    return { value, client };
  }

  it('loads the account, probes the video and exits 0 on a caption', async () => {
    const rt = runtime({ kind: 'ok', tracks: [ASR], track: ASR, format: 'vtt', text: 'ola' });
    const lines: string[] = [];
    await expect(main(['--account', ACCOUNT, '--video', VIDEO, '--format', 'vtt'], FULL_ENV, (line) => lines.push(line), rt.value)).resolves.toBe(0);
    expect(rt.value.loadClient).toHaveBeenCalledWith(ACCOUNT);
    expect(rt.value.probe).toHaveBeenCalledWith(rt.client, VIDEO, 'vtt');
    expect(lines.join('\n')).toContain('Characters: 3');
    expect(lines.join('\n')).toContain('Format: vtt');
  });

  it('exits 1 when there is no caption to download', async () => {
    const forbidden = runtime({ kind: 'forbidden' });
    await expect(main(['--account', ACCOUNT, '--video', VIDEO], FULL_ENV, () => undefined, forbidden.value)).resolves.toBe(1);
    const quota = runtime({ kind: 'quota_exceeded' });
    await expect(main(['--account', ACCOUNT, '--video', VIDEO], FULL_ENV, () => undefined, quota.value)).resolves.toBe(1);
  });

  it('fails before touching the database when the token encryption key is malformed', async () => {
    const rt = runtime({ kind: 'not_found' });
    await expect(
      main(['--account', ACCOUNT, '--video', VIDEO], { ...FULL_ENV, TOKEN_ENCRYPTION_KEY: 'short' }, () => undefined, rt.value),
    ).rejects.toThrow('TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes');
    expect(rt.value.loadClient).not.toHaveBeenCalled();
  });

  it('fails before touching the database when an env var is missing', async () => {
    const rt = runtime({ kind: 'not_found' });
    await expect(
      main(['--account', ACCOUNT, '--video', VIDEO], { ...FULL_ENV, SUPABASE_SERVICE_ROLE_KEY: undefined }, () => undefined, rt.value),
    ).rejects.toThrow('SUPABASE_SERVICE_ROLE_KEY');
    expect(rt.value.loadClient).not.toHaveBeenCalled();
  });
});

describe('loadStoredYouTubeClient', () => {
  function readOnlySupabase(result: { data: unknown; error: { message: string } | null }) {
    const calls: unknown[][] = [];
    const query = {
      select: (...args: unknown[]) => {
        calls.push(['select', ...args]);
        return query;
      },
      eq: (...args: unknown[]) => {
        calls.push(['eq', ...args]);
        return query;
      },
      maybeSingle: async () => result,
    };
    const client = {
      from: (table: string) => {
        calls.push(['from', table]);
        return query;
      },
    };
    mockServiceClient.mockReturnValue(client);
    return { client, calls };
  }

  it('reads the stored tokens into an in-memory OAuth client without writing anything', async () => {
    const tokens = { access_token: 'access', refresh_token: 'refresh', expiry_date: 1 };
    const { client, calls } = readOnlySupabase({
      data: { user_id: 'user-1', provider: 'youtube', provider_account_id: 'UCchannel' },
      error: null,
    });
    mockTokens.mockResolvedValueOnce({ tokens, account: {} });
    const oauth = new OAuth2Client();
    const on = vi.spyOn(oauth, 'on');
    const setCredentials = vi.spyOn(oauth, 'setCredentials');
    const refreshAccessToken = vi.spyOn(oauth, 'refreshAccessToken');
    mockCreateOAuth.mockResolvedValueOnce(oauth);

    await expect(loadStoredYouTubeClient(ACCOUNT)).resolves.toBe(oauth);
    expect(calls).toEqual([
      ['from', 'social_accounts'],
      ['select', 'user_id, provider, provider_account_id'],
      ['eq', 'id', ACCOUNT],
    ]);
    expect(mockTokens).toHaveBeenCalledWith(client, 'user-1', 'youtube', 'UCchannel');
    expect(setCredentials).toHaveBeenCalledWith(tokens);
    expect(refreshAccessToken).not.toHaveBeenCalled();
    expect(on).not.toHaveBeenCalled();
    expect(oauth.listenerCount('tokens')).toBe(0);
  });

  it('refuses a missing account, another provider and a failed read', async () => {
    readOnlySupabase({ data: null, error: null });
    await expect(loadStoredYouTubeClient(ACCOUNT)).rejects.toThrow(`no social account ${ACCOUNT}`);
    readOnlySupabase({ data: { user_id: 'u', provider: 'tiktok', provider_account_id: 'p' }, error: null });
    await expect(loadStoredYouTubeClient(ACCOUNT)).rejects.toThrow('is tiktok, not youtube');
    readOnlySupabase({ data: null, error: { message: 'boom' } });
    await expect(loadStoredYouTubeClient(ACCOUNT)).rejects.toThrow(`could not read social account ${ACCOUNT}: boom`);
    expect(mockTokens).not.toHaveBeenCalled();
    expect(mockCreateOAuth).not.toHaveBeenCalled();
  });
});
