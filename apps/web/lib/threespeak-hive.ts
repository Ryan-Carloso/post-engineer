import type { Operation, PrivateKey, Transaction } from '@hiveio/dhive';
import { ThreespeakError } from '@/lib/threespeak-error';
import {
  errorMessage,
  isRecord,
  linkThreespeakHivePost,
  normalizeHiveUsername,
  readJsonBody,
  readString,
  stripDashes,
  THREESPEAK_REQUEST_TIMEOUT_MS,
} from '@/lib/threespeak-embed';
import { withCallSignal } from '@/lib/call-signal';
import { scrubErrorText } from '@/lib/scrub-error-text';

const THREESPEAK_WATCH_ORIGIN = 'https://3speak.tv';
const THREESPEAK_COMMUNITY_ID = 'hive-181335';
const THREESPEAK_TITLE_MAX_CHARS = 200;
const THREESPEAK_MAX_TAGS = 10;
const THREESPEAK_HASHTAG_MAX_CHARS = 24;
const THREESPEAK_BENEFICIARIES = [
  { account: 'encoder.pay', weight: 100 },
  { account: 'threespeakfund', weight: 1000 },
];
const HIVE_RPC_NODES = ['https://api.hive.blog', 'https://api.deathwing.me', 'https://anyx.io'];
const HIVE_AUTHORITY_ERROR =
  /missing posting authority|missing required posting authority|missing required authority|missing authority|not authorized|invalid signature|unknown key|irrelevant signature|verify authority/i;
const HIVE_RC_QUOTA_ERROR = /\bhas_mana\b|not enough RC mana/i;
const TRANSACTION_EXPIRATION_MS = 60_000;

class HiveRpcError extends Error {
  readonly rpc: boolean;
  readonly status?: number;

  constructor(message: string, options: { rpc: boolean; status?: number; cause?: unknown }) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'HiveRpcError';
    this.rpc = options.rpc;
    if (options?.status !== undefined) this.status = options.status;
  }
}

function rpcErrorMessage(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!isRecord(value)) return 'Unknown Hive RPC error.';
  const message = readString(value, 'message');
  const data = isRecord(value.data) ? value.data : null;
  const dataMessage = data === null ? null : readString(data, 'message');
  if (dataMessage !== null) {
    return message === null || message === 'Internal Server Error' ? dataMessage : `${message}: ${dataMessage}`;
  }
  if (message !== null) return message;
  return 'Unknown Hive RPC error.';
}

async function hiveRpc<T>(
  method: string,
  params: unknown[],
  fetchFn: typeof fetch,
  callSignal?: AbortSignal,
): Promise<T> {
  let lastFailure: HiveRpcError = new HiveRpcError('No Hive RPC node responded.', { rpc: false });
  for (const node of HIVE_RPC_NODES) {
    let response: Response;
    try {
      response = await fetchFn(node, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: withCallSignal(callSignal, THREESPEAK_REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      lastFailure = new HiveRpcError(`Hive RPC request failed: ${errorMessage(error)}`, { rpc: false, cause: error });
      if (callSignal?.aborted === true) break;
      continue;
    }
    if (!response.ok) {
      lastFailure = new HiveRpcError(`Hive RPC request failed (HTTP ${response.status}).`, {
        rpc: false,
        status: response.status,
      });
      continue;
    }
    const body = await readJsonBody(response);
    if (body.error !== undefined) {
      throw new HiveRpcError(rpcErrorMessage(body.error), { rpc: true });
    }
    if (!('result' in body)) {
      lastFailure = new HiveRpcError('Hive RPC response had no result.', { rpc: false });
      continue;
    }
    return body.result as T;
  }
  throw lastFailure;
}

function postingKeyAuthorized(account: unknown, publicKey: string): boolean {
  if (!isRecord(account)) return false;
  const posting = account.posting;
  if (!isRecord(posting)) return false;
  const threshold = posting.weight_threshold;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold <= 0) return false;
  const keyAuths = posting.key_auths;
  if (!Array.isArray(keyAuths)) return false;
  let weight = 0;
  for (const entry of keyAuths) {
    if (!Array.isArray(entry) || entry[0] !== publicKey) continue;
    if (typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] > 0) weight += entry[1];
  }
  return weight >= threshold;
}

export async function loginToThreespeak(
  username: string,
  postingKey: string,
  fetchFn: typeof fetch = fetch,
  callSignal?: AbortSignal,
): Promise<{ username: string; accessToken: string }> {
  const normalized = normalizeHiveUsername(username);
  const trimmedKey = postingKey.trim();
  const { PrivateKey: HivePrivateKey } = await import('@hiveio/dhive');
  let privateKey: PrivateKey;
  try {
    privateKey = HivePrivateKey.fromString(trimmedKey);
  } catch {
    throw new ThreespeakError('invalid_credentials', 'Invalid Hive posting key.');
  }
  const publicKey = privateKey.createPublic().toString();

  let accounts: unknown;
  try {
    accounts = await hiveRpc<unknown>('condenser_api.get_accounts', [[normalized]], fetchFn, callSignal);
  } catch (error) {
    if (error instanceof HiveRpcError) {
      throw new ThreespeakError('login_failed', 'Hive credential check failed.', {
        cause: error,
        ...(error.status === undefined ? {} : { status: error.status }),
      });
    }
    throw error;
  }
  if (!Array.isArray(accounts)) {
    throw new ThreespeakError('login_failed', 'Hive returned an unexpected account response.');
  }
  if (accounts.length === 0) {
    throw new ThreespeakError('invalid_credentials', 'Unknown Hive username.');
  }
  if (!postingKeyAuthorized(accounts[0], publicKey)) {
    throw new ThreespeakError('invalid_credentials', 'Hive posting key is not authorized for this account.');
  }
  return { username: normalized, accessToken: trimmedKey };
}

export interface ThreespeakProfile {
  displayName: string | null;
  pictureUrl: string | null;
}

function metadataObject(value: unknown): Record<string, unknown> | null {
  if (isRecord(value)) return value;
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function profileImageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  } catch {
    return null;
  }
  return value;
}

function profileFromAccount(account: unknown): ThreespeakProfile {
  if (!isRecord(account)) return { displayName: null, pictureUrl: null };
  const postingMetadata = metadataObject(account.posting_json_metadata);
  const legacyMetadata = metadataObject(account.json_metadata);
  const candidates = [postingMetadata?.profile, legacyMetadata?.profile];
  let displayName: string | null = null;
  let pictureUrl: string | null = null;
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    if (displayName === null) {
      const name = readString(candidate, 'name');
      if (name !== null && name.trim() !== '') displayName = name.trim();
    }
    if (pictureUrl === null) {
      pictureUrl = profileImageUrl(candidate.profile_image);
    }
  }
  return { displayName, pictureUrl };
}

export async function fetchThreespeakProfile(
  username: string,
  fetchFn: typeof fetch = fetch,
  callSignal?: AbortSignal,
): Promise<ThreespeakProfile> {
  const normalized = normalizeHiveUsername(username);
  let accounts: unknown;
  try {
    accounts = await hiveRpc<unknown>('condenser_api.get_accounts', [[normalized]], fetchFn, callSignal);
  } catch (error) {
    if (error instanceof HiveRpcError) {
      throw new ThreespeakError('login_failed', 'Hive profile lookup failed.', {
        cause: error,
        ...(error.status === undefined ? {} : { status: error.status }),
      });
    }
    throw error;
  }
  if (!Array.isArray(accounts)) {
    throw new ThreespeakError('login_failed', 'Hive returned an unexpected account response.');
  }
  return profileFromAccount(accounts[0]);
}

export function* extractHashtags(caption: string): Generator<string, void, undefined> {
  const seen = new Set<string>();
  for (const match of caption.matchAll(/#([A-Za-z0-9_-]+)/g)) {
    const tag = match[1].toLowerCase();
    if (seen.has(tag)) continue;
    seen.add(tag);
    yield tag;
  }
}

function buildThreespeakTags(caption: string): string[] {
  const tags = [THREESPEAK_COMMUNITY_ID];
  for (const raw of extractHashtags(caption)) {
    const tag = stripDashes(raw.replace(/_/g, '-'));
    if (tag === '' || tag.length > THREESPEAK_HASHTAG_MAX_CHARS || tags.includes(tag)) continue;
    tags.push(tag);
    if (tags.length >= THREESPEAK_MAX_TAGS) break;
  }
  return tags;
}

function buildThreespeakTitle(caption: string, permlink: string): string {
  const title = caption.split('\n')[0].trim().slice(0, THREESPEAK_TITLE_MAX_CHARS).trim();
  return title === '' ? permlink : title;
}

export function threespeakWatchUrl(owner: string, permlink: string): string {
  return `${THREESPEAK_WATCH_ORIGIN}/watch?v=${owner}/${permlink}`;
}

export interface PublishThreespeakUploadedInput {
  username: string;
  postingKey: string;
  embedPermlink: string;
  embedUrl: string;
  duration: number;
  caption: string;
  signal?: AbortSignal;
}

interface HiveDynamicGlobalProperties {
  head_block_number: number;
  head_block_id: string;
  time: string;
}

function parseGlobalProperties(raw: unknown): HiveDynamicGlobalProperties {
  if (!isRecord(raw)) {
    throw new ThreespeakError('publish_failed', 'Hive returned no dynamic global properties.');
  }
  const headBlockNumber = raw.head_block_number;
  const headBlockId = raw.head_block_id;
  const time = raw.time;
  if (
    typeof headBlockNumber !== 'number'
    || !Number.isInteger(headBlockNumber)
    || typeof headBlockId !== 'string'
    || !/^[0-9a-fA-F]{40}$/.test(headBlockId)
    || typeof time !== 'string'
  ) {
    throw new ThreespeakError('publish_failed', 'Hive returned invalid dynamic global properties.');
  }
  return { head_block_number: headBlockNumber, head_block_id: headBlockId, time };
}

function hiveExpiration(time: string): string {
  const iso = time.endsWith('Z') ? time : `${time}Z`;
  const base = new Date(iso).getTime();
  if (Number.isNaN(base)) {
    throw new ThreespeakError('publish_failed', 'Hive returned an invalid block time.');
  }
  return new Date(base + TRANSACTION_EXPIRATION_MS).toISOString().slice(0, -5);
}

function hiveFailureDetail(error: HiveRpcError): string {
  return scrubErrorText(error.message);
}

function broadcastFailure(error: HiveRpcError): ThreespeakError {
  if (HIVE_RC_QUOTA_ERROR.test(error.message)) {
    return new ThreespeakError('rc_quota', 'Hive RC mana is insufficient for this post.', {
      cause: error,
      detail: hiveFailureDetail(error),
    });
  }
  if (HIVE_AUTHORITY_ERROR.test(error.message)) {
    return new ThreespeakError('invalid_credentials', 'Hive rejected the posting key.', {
      cause: error,
      detail: hiveFailureDetail(error),
    });
  }
  return new ThreespeakError('publish_failed', 'Hive broadcast failed.', {
    cause: error,
    detail: hiveFailureDetail(error),
    ...(error.status === undefined ? {} : { status: error.status }),
  });
}

export async function publishThreespeakUploadedVideo(
  input: PublishThreespeakUploadedInput,
  fetchFn: typeof fetch = fetch,
): Promise<{ videoId: string; permalink: string }> {
  const username = normalizeHiveUsername(input.username);
  const { PrivateKey: HivePrivateKey } = await import('@hiveio/dhive');
  let privateKey: PrivateKey;
  try {
    privateKey = HivePrivateKey.fromString(input.postingKey.trim());
  } catch {
    throw new ThreespeakError('invalid_credentials', 'Invalid Hive posting key.');
  }

  const caption = input.caption.trim();
  const title = buildThreespeakTitle(caption, input.embedPermlink);
  const tags = buildThreespeakTags(caption);
  const body = `${input.embedUrl}\n\n${caption}`;
  const jsonMetadata = {
    app: '3speak/embed',
    format: 'markdown',
    tags,
    links: [input.embedUrl],
    video: {
      platform: '3speak',
      url: input.embedUrl,
      info: {
        platform: '3speak',
        author: username,
        permlink: input.embedPermlink,
        title,
        duration: input.duration,
      },
    },
  };
  const operations: Operation[] = [
    ['comment', {
      parent_author: '',
      parent_permlink: THREESPEAK_COMMUNITY_ID,
      author: username,
      permlink: input.embedPermlink,
      title,
      body,
      json_metadata: JSON.stringify(jsonMetadata),
    }],
    ['comment_options', {
      author: username,
      permlink: input.embedPermlink,
      max_accepted_payout: '1000000.000 HBD',
      percent_hbd: 10000,
      allow_votes: true,
      allow_curation_rewards: true,
      extensions: [[0, { beneficiaries: THREESPEAK_BENEFICIARIES }]],
    }],
  ];

  const alreadyOnChain = await hivePostExists(username, input.embedPermlink, fetchFn, input.signal);
  if (!alreadyOnChain) {
    await broadcastHivePost(operations, privateKey, fetchFn, input.signal);
  }

  const hiveTags = ['3speak', ...tags.filter((tag) => tag !== THREESPEAK_COMMUNITY_ID)];
  try {
    await linkThreespeakHivePost(
      {
        embedPermlink: input.embedPermlink,
        hiveAuthor: username,
        hivePermlink: input.embedPermlink,
        hiveTitle: title,
        hiveBody: body,
        hiveTags,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      },
      fetchFn,
    );
  } catch (error) {
    const status = error instanceof ThreespeakError ? error.status : undefined;
    const detail = error instanceof ThreespeakError ? error.detail : undefined;
    throw new ThreespeakError('publish_failed', 'Hive post published but 3Speak embed link failed.', {
      cause: error,
      ...(status === undefined ? {} : { status }),
      ...(detail === undefined ? {} : { detail }),
    });
  }

  return { videoId: input.embedPermlink, permalink: threespeakWatchUrl(username, input.embedPermlink) };
}

function hiveRequestFailure(error: HiveRpcError): ThreespeakError {
  return new ThreespeakError('publish_failed', 'Hive request failed.', {
    cause: error,
    detail: hiveFailureDetail(error),
    ...(error.status === undefined ? {} : { status: error.status }),
  });
}

function hivePostMissing(error: HiveRpcError, username: string, permlink: string): boolean {
  return error.rpc && error.message.includes(`Post ${username}/${permlink} does not exist`);
}

async function hivePostExists(
  username: string,
  permlink: string,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<boolean> {
  let content: unknown;
  try {
    content = await hiveRpc<unknown>('condenser_api.get_content', [username, permlink], fetchFn, signal);
  } catch (error) {
    if (error instanceof HiveRpcError && hivePostMissing(error, username, permlink)) return false;
    if (error instanceof HiveRpcError) throw hiveRequestFailure(error);
    throw error;
  }
  return isRecord(content) && readString(content, 'author') === username && readString(content, 'permlink') === permlink;
}

async function broadcastHivePost(
  operations: Operation[],
  privateKey: PrivateKey,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<void> {
  const { cryptoUtils } = await import('@hiveio/dhive');
  let propsRaw: unknown;
  try {
    propsRaw = await hiveRpc<unknown>('condenser_api.get_dynamic_global_properties', [], fetchFn, signal);
  } catch (error) {
    if (error instanceof HiveRpcError) throw hiveRequestFailure(error);
    throw error;
  }
  const props = parseGlobalProperties(propsRaw);

  const transaction: Transaction = {
    ref_block_num: props.head_block_number & 0xffff,
    ref_block_prefix: Buffer.from(props.head_block_id, 'hex').readUInt32LE(4),
    expiration: hiveExpiration(props.time),
    operations,
    extensions: [],
  };
  const signed = cryptoUtils.signTransaction(transaction, privateKey);
  try {
    await hiveRpc<unknown>('condenser_api.broadcast_transaction', [signed], fetchFn, signal);
  } catch (error) {
    if (error instanceof HiveRpcError) throw broadcastFailure(error);
    throw error;
  }
}
