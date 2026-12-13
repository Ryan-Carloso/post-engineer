import {
  deleteFacebookScheduled,
  readFacebookScheduledStatus,
  updateFacebookScheduled,
} from '@/lib/native/facebook';
import { deleteFanvueScheduled, readFanvueScheduledStatus, updateFanvueScheduled } from '@/lib/native/fanvue';
import { resolveNativeToken } from '@/lib/native/token-lookup';
import { postYouTubeFirstComment } from '@/lib/first-comment/youtube';
import {
  YOUTUBE_WATCH_URL,
  deleteYoutubeScheduled,
  readYoutubeScheduledStatus,
  setYoutubeScheduledThumbnail,
  updateYoutubeScheduled,
} from '@/lib/native/youtube';
import type { YoutubeThumbnail } from '@/lib/upload/youtube-thumbnail';
import { canDeleteRemote, type NativeFailureCode, type NativeNetwork, type NativeResult, type NativeStatus } from '@/lib/native/types';
import { redactCredentialFragments } from '@/lib/scrub';

const MESSAGE_MAX_CHARS = 200;
const FACEBOOK_ITEM_URL = 'https://www.facebook.com/';
const FANVUE_ITEM_URL = 'https://www.fanvue.com/posts/';

export interface NativeTarget {
  network: NativeNetwork;
  userId: string;
  accountId: string;
  remoteId: string;
  kind: 'video' | 'feed';
}

export interface NativeEdit {
  publishAt?: Date;
  title?: string;
  description?: string;
  tags?: string[];
  thumbnail?: YoutubeThumbnail;
}

export interface NativeAdapter {
  network: NativeNetwork;
  canDeleteRemote: boolean;
  remoteUrl(target: NativeTarget): string;
  update(target: NativeTarget, edit: NativeEdit, now: Date): Promise<NativeResult<{ publishAt: Date }>>;
  remove(target: NativeTarget, signal?: AbortSignal): Promise<NativeResult<{ removed: true }>>;
  read(target: NativeTarget): Promise<NativeResult<{ status: NativeStatus; url: string | null }>>;
  postComment?(target: NativeTarget, text: string): Promise<void>;
}

export interface NativeTokenRequest {
  userId: string;
  accountId: string;
}

export type NativeTokenResolver = (network: NativeNetwork, request: NativeTokenRequest) => Promise<string>;

export interface NativeAdapterDeps {
  resolveToken?: NativeTokenResolver;
  fetchImpl?: typeof fetch;
}

const ITEM_URL: Record<NativeNetwork, (remoteId: string) => string> = {
  youtube: (remoteId) => YOUTUBE_WATCH_URL + encodeURIComponent(remoteId),
  facebook: (remoteId) => FACEBOOK_ITEM_URL + encodeURIComponent(remoteId),
  fanvue: (remoteId) => FANVUE_ITEM_URL + encodeURIComponent(remoteId),
};

function failure<T>(code: NativeFailureCode, text: string): NativeResult<T> {
  return { ok: false, code, message: redactCredentialFragments(text).slice(0, MESSAGE_MAX_CHARS) };
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) return 'the account token could not be read';
  return error.message === '' ? error.name : error.message;
}

async function tokenFor(
  network: NativeNetwork,
  target: NativeTarget,
  deps: NativeAdapterDeps,
): Promise<NativeResult<string>> {
  const resolve = deps.resolveToken ?? resolveNativeToken;
  try {
    const token = await resolve(network, { userId: target.userId, accountId: target.accountId });
    if (token === '') return failure('unauthorized', `no ${network} token is stored for this account`);
    return { ok: true, value: token };
  } catch (error) {
    return failure('unauthorized', describe(error));
  }
}

function tokenFailed(token: NativeResult<string>): token is { ok: false; code: NativeFailureCode; message: string } {
  return !token.ok;
}

function youtubePublishAt(edit: NativeEdit, result: string): Date {
  if (edit.publishAt !== undefined) return edit.publishAt;
  return new Date(result);
}

function fanvueText(edit: NativeEdit): string | undefined {
  if (edit.title !== undefined && edit.description !== undefined) return `${edit.title}\n\n${edit.description}`;
  if (edit.title !== undefined) return edit.title;
  return edit.description;
}

const youtubeAdapter = (deps: NativeAdapterDeps): NativeAdapter => ({
  network: 'youtube',
  canDeleteRemote: canDeleteRemote('youtube'),
  remoteUrl: (target) => ITEM_URL.youtube(target.remoteId),
  async update(target, edit, now) {
    const token = await tokenFor('youtube', target, deps);
    if (tokenFailed(token)) return token;
    const result = await updateYoutubeScheduled({
      token: token.value,
      videoId: target.remoteId,
      fetchImpl: deps.fetchImpl,
      ...(edit.publishAt === undefined ? {} : { publishAt: edit.publishAt.toISOString() }),
      ...(edit.title === undefined ? {} : { title: edit.title }),
      ...(edit.description === undefined ? {} : { description: edit.description }),
      ...(edit.tags === undefined ? {} : { tags: edit.tags }),
    });
    if (!result.ok) return result;
    const publishAt = youtubePublishAt(edit, result.value.publishAt);
    if (publishAt.getTime() <= now.getTime()) return failure('window', 'YouTube has no future publish time for this video');
    if (edit.thumbnail !== undefined) {
      const set = await setYoutubeScheduledThumbnail({
        token: token.value,
        videoId: target.remoteId,
        thumbnail: edit.thumbnail,
        fetchImpl: deps.fetchImpl,
      });
      if (!set.ok) return set;
    }
    return { ok: true, value: { publishAt } };
  },
  async remove(target, signal) {
    const token = await tokenFor('youtube', target, deps);
    if (tokenFailed(token)) return token;
    const result = await deleteYoutubeScheduled({
      token: token.value,
      videoId: target.remoteId,
      fetchImpl: deps.fetchImpl,
      ...(signal === undefined ? {} : { signal }),
    });
    if (result.ok || result.code === 'not_found') return { ok: true, value: { removed: true } };
    return result;
  },
  async read(target) {
    const token = await tokenFor('youtube', target, deps);
    if (tokenFailed(token)) return token;
    const result = await readYoutubeScheduledStatus({
      token: token.value,
      videoId: target.remoteId,
      fetchImpl: deps.fetchImpl,
    });
    if (!result.ok) return result;
    return { ok: true, value: { status: result.value.status, url: result.value.url } };
  },
  async postComment(target, text) {
    const token = await tokenFor('youtube', target, deps);
    if (tokenFailed(token)) throw new Error(token.message);
    await postYouTubeFirstComment({ accessToken: token.value, videoId: target.remoteId, text });
  },
});

const facebookAdapter = (deps: NativeAdapterDeps): NativeAdapter => ({
  network: 'facebook',
  canDeleteRemote: canDeleteRemote('facebook'),
  remoteUrl: (target) => ITEM_URL.facebook(target.remoteId),
  async update(target, edit, now) {
    if (edit.publishAt === undefined || edit.description === undefined) {
      return failure('unsupported', 'Facebook has no way to reschedule a post without rewriting its text');
    }
    const token = await tokenFor('facebook', target, deps);
    if (tokenFailed(token)) return token;
    const result = await updateFacebookScheduled({
      pageAccessToken: token.value,
      itemId: target.remoteId,
      kind: target.kind === 'feed' ? 'feed' : 'video',
      publishAt: edit.publishAt,
      now,
      message: edit.description,
      fetchImpl: deps.fetchImpl,
    });
    if (!result.ok) return result;
    return { ok: true, value: { publishAt: result.value.publishAt } };
  },
  async remove(target, signal) {
    const token = await tokenFor('facebook', target, deps);
    if (tokenFailed(token)) return token;
    const result = await deleteFacebookScheduled({
      pageAccessToken: token.value,
      itemId: target.remoteId,
      fetchImpl: deps.fetchImpl,
      ...(signal === undefined ? {} : { signal }),
    });
    if (result.ok || result.code === 'not_found') return { ok: true, value: { removed: true } };
    return result;
  },
  async read(target) {
    const token = await tokenFor('facebook', target, deps);
    if (tokenFailed(token)) return token;
    const result = await readFacebookScheduledStatus({
      pageAccessToken: token.value,
      itemId: target.remoteId,
      kind: target.kind === 'feed' ? 'feed' : 'video',
      fetchImpl: deps.fetchImpl,
    });
    if (!result.ok) return result;
    return { ok: true, value: { status: result.value.status, url: result.value.url } };
  },
});

async function fanvuePublishAtOf(
  token: string,
  target: NativeTarget,
  deps: NativeAdapterDeps,
  now: Date,
): Promise<NativeResult<{ publishAt: Date }>> {
  const reading = await readFanvueScheduledStatus({
    token,
    postUuid: target.remoteId,
    now,
    fetchImpl: deps.fetchImpl,
  });
  if (!reading.ok) return reading;
  if (reading.value.publishAt === null) {
    return failure('unsupported', 'fanvue has already published this post, so it has no publish time left');
  }
  const publishAt = new Date(reading.value.publishAt);
  if (Number.isNaN(publishAt.getTime())) return failure('transient', 'fanvue returned an unreadable publish time');
  return { ok: true, value: { publishAt } };
}

const fanvueAdapter = (deps: NativeAdapterDeps): NativeAdapter => ({
  network: 'fanvue',
  canDeleteRemote: canDeleteRemote('fanvue'),
  remoteUrl: (target) => ITEM_URL.fanvue(target.remoteId),
  async update(target, edit, now) {
    const token = await tokenFor('fanvue', target, deps);
    if (tokenFailed(token)) return token;
    const text = fanvueText(edit);
    const result = await updateFanvueScheduled({
      token: token.value,
      postUuid: target.remoteId,
      now,
      fetchImpl: deps.fetchImpl,
      ...(edit.publishAt === undefined ? {} : { publishAt: edit.publishAt }),
      ...(text === undefined ? {} : { text }),
    });
    if (!result.ok) return result;
    if (edit.publishAt !== undefined) return { ok: true, value: { publishAt: edit.publishAt } };
    return fanvuePublishAtOf(token.value, target, deps, now);
  },
  async remove(target, signal) {
    const token = await tokenFor('fanvue', target, deps);
    if (tokenFailed(token)) return token;
    const result = await deleteFanvueScheduled({
      token: token.value,
      postUuid: target.remoteId,
      fetchImpl: deps.fetchImpl,
      ...(signal === undefined ? {} : { signal }),
    });
    if (result.ok || result.code === 'not_found') return { ok: true, value: { removed: true } };
    return result;
  },
  async read(target) {
    const token = await tokenFor('fanvue', target, deps);
    if (tokenFailed(token)) return token;
    const result = await readFanvueScheduledStatus({
      token: token.value,
      postUuid: target.remoteId,
      now: new Date(),
      fetchImpl: deps.fetchImpl,
    });
    if (!result.ok) return result;
    return { ok: true, value: { status: result.value.status, url: result.value.publicUrl } };
  },
});

const ADAPTERS: Record<NativeNetwork, (deps: NativeAdapterDeps) => NativeAdapter> = {
  youtube: youtubeAdapter,
  facebook: facebookAdapter,
  fanvue: fanvueAdapter,
};

export function getNativeAdapter(network: NativeNetwork, deps: NativeAdapterDeps = {}): NativeAdapter {
  return ADAPTERS[network](deps);
}
