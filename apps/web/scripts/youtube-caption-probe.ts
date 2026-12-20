import { z } from 'zod';
import type { OAuth2Client } from 'google-auth-library';
import { createGoogleOAuth2Client } from '@/lib/youtube';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import {
  CAPTION_DOWNLOAD_DOCS_URL,
  CAPTION_FORMATS,
  CAPTION_PROBE_QUOTA_UNITS,
  CAPTION_STORAGE_POLICY_URL,
  CAPTION_TEXT_MAX_STORAGE_DAYS,
  isYouTubeVideoId,
  probeAutoCaption,
  type CaptionFormat,
  type CaptionProbeResult,
  type CaptionTrack,
} from '@/lib/youtube-captions';
import { tokenEncryptionKeyProblem } from '@/lib/server-env';
import { runIfMain } from './run-main';

export const REQUIRED_ENV = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'TOKEN_ENCRYPTION_KEY',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REDIRECT_URI',
] as const;

export const USAGE = [
  'usage (from apps/web): node --experimental-transform-types --import ./scripts/ts-loader.mjs scripts/youtube-caption-probe.ts --account <social account id> --video <youtube video id> [--format srt|vtt]',
  "Read-only: lists the caption tracks of one of that YouTube account's own videos and downloads the serving auto-generated (ASR) track.",
  `Writes nothing to the database and keeps a refreshed token in memory only. Costs up to ${CAPTION_PROBE_QUOTA_UNITS} YouTube quota units.`,
  `Needs ${REQUIRED_ENV.join(', ')}.`,
].join('\n');

export const PREVIEW_CHARS = 500;

export interface ProbeArgs {
  account: string;
  video: string;
  format: CaptionFormat;
}

function flagValue(argv: readonly string[], index: number, flag: string, what: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${flag} takes ${what}`);
  return value;
}

function isCaptionFormat(value: string): value is CaptionFormat {
  return CAPTION_FORMATS.some((format) => format === value);
}

function readFlag(args: Partial<ProbeArgs>, flag: string, value: string): void {
  if (flag === '--account') {
    if (!z.uuid().safeParse(value).success) throw new Error(`--account takes a social account id (uuid), got ${JSON.stringify(value)}`);
    args.account = value;
  } else if (flag === '--video') {
    if (!isYouTubeVideoId(value)) throw new Error(`--video takes an 11-character YouTube video id, got ${JSON.stringify(value)}`);
    args.video = value;
  } else {
    if (!isCaptionFormat(value)) throw new Error(`--format takes ${CAPTION_FORMATS.join(' or ')}, got ${JSON.stringify(value)}`);
    args.format = value;
  }
}

const FLAG_VALUES = new Map<string, string>([
  ['--account', 'a social account id'],
  ['--video', 'a YouTube video id'],
  ['--format', CAPTION_FORMATS.join(' or ')],
]);

export function parseArgs(argv: readonly string[]): ProbeArgs {
  const args: Partial<ProbeArgs> = {};
  const seen = new Set<string>();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const what = FLAG_VALUES.get(flag);
    if (what === undefined) throw new Error(`unknown argument ${String(flag)}`);
    if (seen.has(flag)) throw new Error(`${flag} given twice`);
    seen.add(flag);
    readFlag(args, flag, flagValue(argv, index, flag, what));
  }
  if (args.account === undefined) throw new Error('--account is required');
  if (args.video === undefined) throw new Error('--video is required');
  return { account: args.account, video: args.video, format: args.format === undefined ? 'srt' : args.format };
}

export function assertEnv(env: Readonly<Record<string, string | undefined>>): void {
  const missing = REQUIRED_ENV.filter((name) => {
    const value = env[name];
    return value === undefined || value.trim() === '';
  });
  if (missing.length > 0) throw new Error(`missing environment variable${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`);
  const keyProblem = tokenEncryptionKeyProblem(env);
  if (keyProblem !== null) throw new Error(`invalid environment variable: ${keyProblem}`);
}

function trackLine(track: CaptionTrack): string {
  const draft = track.isDraft ? ' draft' : '';
  return `  ${track.id}  kind=${track.trackKind}  lang=${track.language}  status=${track.status}${draft}  updated=${track.lastUpdated}`;
}

function trackList(tracks: readonly CaptionTrack[]): string[] {
  if (tracks.length === 0) return ['Caption tracks: none'];
  return [`Caption tracks (${tracks.length}):`, ...tracks.map(trackLine)];
}

type FailureKind = Exclude<CaptionProbeResult['kind'], 'ok' | 'not_ready'>;

const FAILURE_LINES: Record<FailureKind, string> = {
  scope_missing: 'YouTube refused (403 insufficient scope): the stored token lacks youtube.force-ssl. Reconnect the YouTube account.',
  forbidden: 'YouTube refused (403 forbidden): this account may not download captions of that video (not its owner, or the track is not downloadable).',
  quota_exceeded: 'YouTube refused (403 quota or rate limit): the project quota or request rate is used up. Try again after the quota resets.',
  not_found: 'YouTube found no such video or caption track (404).',
};

function isFailure(result: CaptionProbeResult): result is Extract<CaptionProbeResult, { kind: FailureKind }> {
  return result.kind !== 'ok' && result.kind !== 'not_ready';
}

export function formatReport(videoId: string, result: CaptionProbeResult): string {
  const header = `Video ${videoId}`;
  if (isFailure(result)) return [header, FAILURE_LINES[result.kind]].join('\n');
  if (result.kind === 'not_ready') {
    return [header, ...trackList(result.tracks), 'Serving ASR track: no (auto captions not ready yet, or the video has none)'].join('\n');
  }
  return [
    header,
    ...trackList(result.tracks),
    `Serving ASR track: yes (${result.track.id}, ${result.track.language})`,
    `Format: ${result.format}`,
    `Characters: ${result.text.length}`,
    `First ${PREVIEW_CHARS} characters:`,
    result.text.slice(0, PREVIEW_CHARS),
    `Quota used: ${CAPTION_PROBE_QUOTA_UNITS} units (${CAPTION_DOWNLOAD_DOCS_URL}).`,
    `Nothing was stored. Raw caption text may be kept at most ${CAPTION_TEXT_MAX_STORAGE_DAYS} days (${CAPTION_STORAGE_POLICY_URL}).`,
  ].join('\n');
}

export async function loadStoredYouTubeClient(accountId: string): Promise<OAuth2Client> {
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from('social_accounts')
    .select('user_id, provider, provider_account_id')
    .eq('id', accountId)
    .maybeSingle();
  if (error) throw new Error(`could not read social account ${accountId}: ${error.message}`);
  if (data === null) throw new Error(`no social account ${accountId}`);
  if (data.provider !== 'youtube') throw new Error(`social account ${accountId} is ${data.provider}, not youtube`);
  const { tokens } = await getSocialAccountTokens(supabase, data.user_id, 'youtube', data.provider_account_id);
  const client = await createGoogleOAuth2Client();
  client.setCredentials(tokens);
  return client;
}

export interface ProbeRuntime {
  loadClient: (accountId: string) => Promise<OAuth2Client>;
  probe: typeof probeAutoCaption;
}

const DEFAULT_RUNTIME: ProbeRuntime = { loadClient: loadStoredYouTubeClient, probe: probeAutoCaption };

export async function main(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  log: (line: string) => void,
  runtime: ProbeRuntime = DEFAULT_RUNTIME,
): Promise<number> {
  const args = parseArgs(argv);
  assertEnv(env);
  const client = await runtime.loadClient(args.account);
  const result = await runtime.probe(client, args.video, args.format);
  log(formatReport(args.video, result));
  return result.kind === 'ok' ? 0 : 1;
}

runIfMain(import.meta.url, USAGE, (argv) => main(argv, process.env, console.log));
