import 'server-only';

import { createHash } from 'node:crypto';
import { InstagramApiError } from '@/lib/errors';
import { InstagramService } from '@/lib/instagram';
import {
  createInstagramContainer,
  isAmbiguousInstagramError,
  publishInstagramContainer,
  readInstagramContainer,
  readRecentInstagramMedia,
  throwInstagramApiError,
  type InstagramPublishResult,
  type InstagramRecentMedia,
} from '@/lib/instagram-container';
import { logger } from '@/lib/logger';
import {
  RemotePendingError,
  RemoteUnknownError,
  type PendingRemote,
  type PublishCall,
} from '@/lib/upload/remote-work';

export const INSTAGRAM_AUTO_PUBLISH_WINDOW_MS = 6 * 60 * 60 * 1000;
const INSTAGRAM_RECONCILE_DEADLINE_MS = 23 * 60 * 60 * 1000;
const INSTAGRAM_REPUBLISH_GRACE_MS = 5 * 60 * 1000;
const INSTAGRAM_BACKOFF_SECONDS = [60, 120, 300, 600, 900, 1800, 3600] as const;
const FIRST_POLL_MS = 15_000;
const FIRST_POLL_INTERVAL_MS = 3_000;
const LABEL = 'Instagram container';

export interface InstagramAccountPublish {
  igUserId: string;
  accessToken: string;
  caption: string;
  mediaUrl: string;
  mediaUrls?: string[];
  isVideo: boolean;
  aiLabel: boolean;
}

interface Flow {
  call: PublishCall;
  input: InstagramAccountPublish;
  apiVersion: string;
  captionHash: string;
  noteContainer?: (creationId: string) => void;
  stillProcessingWarned?: boolean;
  stillProcessingEscalated?: boolean;
}

const inFlight = new Map<string, Promise<InstagramPublishResult>>();

function flightKey(accountId: string, discriminator: string): string {
  return `${accountId}\0${discriminator}`;
}

async function guarded<T>(context: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof InstagramApiError) throw error;
    throwInstagramApiError(error, context);
  }
}

function nowOf(flow: Flow): Date {
  return flow.call.clock === undefined ? new Date() : flow.call.clock();
}

function captionHashOf(caption: string): string {
  return createHash('sha256').update(caption.trim()).digest('hex');
}

function backoffSeconds(checks: number): number {
  const index = Math.min(Math.max(checks, 1) - 1, INSTAGRAM_BACKOFF_SECONDS.length - 1);
  return INSTAGRAM_BACKOFF_SECONDS[index] ?? 3600;
}

function parked(
  flow: Flow,
  remote: PendingRemote,
  delaySeconds?: number,
  message?: string,
  stillProcessing = false,
): RemotePendingError {
  const now = nowOf(flow);
  const checks = remote.checks + 1;
  const next: PendingRemote = {
    ...remote,
    checks,
    captionHash: remote.captionHash ?? flow.captionHash,
    nextCheckAt: new Date(now.getTime() + (delaySeconds ?? backoffSeconds(checks)) * 1000).toISOString(),
    ...(remote.publishAttemptedAt === undefined ? {} : { stage: 'reconciling' as const }),
  };
  const fields = {
    creation_id: remote.id,
    checks,
    next_check_at: next.nextCheckAt,
  };
  if (!stillProcessing) {
    logger.warn('[instagram] publish reconciling', fields);
  } else if (now.getTime() - Date.parse(remote.firstCheckAt) > INSTAGRAM_AUTO_PUBLISH_WINDOW_MS) {
    if (flow.stillProcessingEscalated === true) {
      logger.info('[instagram] publish reconciling', fields);
    } else {
      flow.stillProcessingEscalated = true;
      logger.warn('[instagram] publish reconciling', fields);
    }
  } else if (remote.checks === 0 && flow.stillProcessingWarned !== true) {
    flow.stillProcessingWarned = true;
    logger.warn('[instagram] publish reconciling', fields);
  } else {
    logger.info('[instagram] publish reconciling', fields);
  }
  return new RemotePendingError(LABEL, next, message ?? `${LABEL} is reconciling after an ambiguous publish attempt`);
}

function unknown(remote: PendingRemote): RemoteUnknownError {
  const detail =
    `container ${remote.id} first seen ${remote.firstCheckAt}` +
    (remote.publishAttemptedAt === undefined ? '' : `, publish attempted ${remote.publishAttemptedAt}`) +
    ', no matching live post found before the reconcile deadline';
  return new RemoteUnknownError(LABEL, remote, detail);
}

function normalizeCaption(caption: string): string {
  return caption.trim().replace(/\s+/g, ' ').toLowerCase();
}

function captionMatches(expected: string, actual: string | undefined): boolean {
  if (actual === undefined) return false;
  const wanted = normalizeCaption(expected);
  const found = normalizeCaption(actual);
  if (wanted === '' || found === '') return false;
  return found === wanted || found.startsWith(wanted) || wanted.startsWith(found);
}

function mediaTypeMatches(flow: Flow, media: InstagramRecentMedia): boolean {
  if (media.mediaType === undefined) return true;
  return flow.input.isVideo
    ? media.mediaType === 'VIDEO' || media.mediaType === 'REELS'
    : media.mediaType === 'IMAGE' || media.mediaType === 'CAROUSEL_ALBUM';
}

async function findLivePost(flow: Flow, remote: PendingRemote): Promise<InstagramPublishResult | null> {
  const recent = await guarded('readRecentMedia', () =>
    readRecentInstagramMedia(flow.apiVersion, flow.input.igUserId, flow.input.accessToken, flow.call.signal),
  );
  const attemptedAt =
    remote.publishAttemptedAt === undefined ? Date.parse(remote.firstCheckAt) : Date.parse(remote.publishAttemptedAt);
  const earliest = attemptedAt - INSTAGRAM_REPUBLISH_GRACE_MS;
  const match = recent.find((media) => {
    if (!captionMatches(flow.input.caption, media.caption)) return false;
    if (!mediaTypeMatches(flow, media)) return false;
    if (media.timestamp === undefined) return true;
    const postedAt = Date.parse(media.timestamp);
    return Number.isNaN(postedAt) || postedAt >= earliest;
  });
  if (match === undefined) return null;
  return {
    mediaId: remote.id,
    postId: match.id,
    ...(match.permalink === undefined ? {} : { permalink: match.permalink }),
  };
}

async function publishOnce(flow: Flow, remote: PendingRemote): Promise<InstagramPublishResult> {
  const attempted: PendingRemote = {
    ...remote,
    stage: 'reconciling',
    publishAttemptedAt: remote.publishAttemptedAt ?? nowOf(flow).toISOString(),
    lastPublishAttemptedAt: nowOf(flow).toISOString(),
    captionHash: flow.captionHash,
  };
  try {
    await flow.call.remember(flow.input.igUserId, attempted);
  } catch {
    throw parked(flow, remote);
  }
  try {
    return await guarded('publishContainer', () =>
      publishInstagramContainer(
        flow.apiVersion,
        flow.input.igUserId,
        flow.input.accessToken,
        remote.id,
        flow.call.signal,
      ),
    );
  } catch (error) {
    if (!isAmbiguousInstagramError(error)) throw error;
    const live = await findLivePost(flow, attempted).catch(() => null);
    if (live !== null) return live;
    throw parked(flow, attempted);
  }
}

async function readState(
  flow: Flow,
  remote: PendingRemote,
  deadlinePassed: boolean,
): Promise<Awaited<ReturnType<typeof readInstagramContainer>>> {
  try {
    return await guarded('readContainer', () =>
      readInstagramContainer(flow.apiVersion, remote.id, flow.input.accessToken, flow.call.signal),
    );
  } catch (error) {
    if (error instanceof InstagramApiError && error.remoteTerminal === true) throw error;
    if (!isAmbiguousInstagramError(error)) throw error;
    if (deadlinePassed) throw unknown(remote);
    throw parked(flow, remote);
  }
}

async function publishReady(flow: Flow, remote: PendingRemote, deadlinePassed: boolean): Promise<InstagramPublishResult> {
  if (remote.publishAttemptedAt === undefined) return publishOnce(flow, remote);
  const now = nowOf(flow);
  const attemptedAt = Date.parse(remote.publishAttemptedAt);
  const lastAttemptedAt = Date.parse(remote.lastPublishAttemptedAt ?? remote.publishAttemptedAt);
  const graceLeftMs = lastAttemptedAt + INSTAGRAM_REPUBLISH_GRACE_MS - now.getTime();
  if (graceLeftMs > 0) throw parked(flow, remote, Math.ceil(graceLeftMs / 1000));
  if (now.getTime() - attemptedAt > INSTAGRAM_AUTO_PUBLISH_WINDOW_MS) {
    if (deadlinePassed) throw unknown(remote);
    throw parked(flow, remote);
  }
  const secondLook = await findLivePost(flow, remote).catch(() => null);
  if (secondLook !== null) return secondLook;
  return publishOnce(flow, remote);
}

async function reconcile(flow: Flow, remote: PendingRemote): Promise<InstagramPublishResult> {
  const deadlinePassed =
    nowOf(flow).getTime() - Date.parse(remote.firstCheckAt) >= INSTAGRAM_RECONCILE_DEADLINE_MS;
  const state = await readState(flow, remote, deadlinePassed);

  if (state === 'published' || remote.publishAttemptedAt !== undefined) {
    const live = await findLivePost(flow, remote).catch(() => null);
    if (live !== null) return live;
    if (state === 'published') {
      if (deadlinePassed) throw unknown(remote);
      throw parked(flow, remote);
    }
  }

  if (state === 'processing') {
    if (deadlinePassed) throw unknown(remote);
    throw parked(flow, remote, undefined, `${LABEL} is still processing`, true);
  }
  return publishReady(flow, remote, deadlinePassed);
}

const CHILD_POLL_INTERVAL_MS = 3_000;
const CHILD_POLL_MAX_ATTEMPTS = 40;

async function createCarouselChildren(flow: Flow): Promise<string[] | undefined> {
  const urls = flow.input.mediaUrls;
  if (urls === undefined || urls.length <= 1 || flow.input.isVideo) return undefined;
  const sleep = flow.call.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const children: string[] = [];
  for (const url of urls) {
    const childId = await guarded('createContainer', () =>
      createInstagramContainer({
        ...flow.input,
        apiVersion: flow.apiVersion,
        signal: flow.call.signal,
        caption: '',
        mediaUrl: url,
        isCarouselItem: true,
      }),
    );
    let ready = false;
    for (let attempt = 0; attempt < CHILD_POLL_MAX_ATTEMPTS && !ready; attempt += 1) {
      const state = await guarded('readContainer', () =>
        readInstagramContainer(flow.apiVersion, childId, flow.input.accessToken, flow.call.signal),
      );
      if (state === 'ready' || state === 'published') ready = true;
      else await sleep(CHILD_POLL_INTERVAL_MS);
    }
    if (!ready) throw new InstagramApiError('Instagram carousel item is still processing', 504);
    children.push(childId);
  }
  return children;
}

async function runFlow(flow: Flow): Promise<InstagramPublishResult> {
  const resume = flow.call.resumeFor(flow.input.igUserId);
  if (resume !== null) return reconcile(flow, resume);

  const children = await createCarouselChildren(flow);
  const creationId = await guarded('createContainer', () =>
    createInstagramContainer({
      ...flow.input,
      apiVersion: flow.apiVersion,
      signal: flow.call.signal,
      ...(children === undefined ? {} : { children }),
    }),
  );
  const startedAt = nowOf(flow);
  const remote: PendingRemote = {
    id: creationId,
    checks: 0,
    firstCheckAt: startedAt.toISOString(),
    captionHash: flow.captionHash,
  };
  try {
    await flow.call.remember(flow.input.igUserId, remote);
  } catch {
    throw parked(flow, remote);
  }
  flow.noteContainer?.(creationId);
  const sleep = flow.call.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let poll = 0; ; poll += 1) {
    try {
      return await reconcile(flow, remote);
    } catch (error) {
      const waitedMs = nowOf(flow).getTime() - startedAt.getTime();
      const stillProcessing =
        error instanceof RemotePendingError && error.message === `${LABEL} is still processing`;
      if (!stillProcessing || poll >= 5 || waitedMs >= FIRST_POLL_MS || flow.call.signal.aborted) throw error;
      await sleep(Math.min(FIRST_POLL_INTERVAL_MS, FIRST_POLL_MS - waitedMs));
    }
  }
}

export async function publishInstagramAccount(
  call: PublishCall | undefined,
  input: InstagramAccountPublish,
): Promise<InstagramPublishResult | null> {
  return publishInstagramAccountOnce(call, input, false);
}

async function publishInstagramAccountOnce(
  call: PublishCall | undefined,
  input: InstagramAccountPublish,
  retriedAfterFlight: boolean,
): Promise<InstagramPublishResult | null> {
  if (call === undefined) {
    const instagram = new InstagramService();
    if (input.mediaUrls !== undefined && input.mediaUrls.length > 1 && !input.isVideo) {
      return instagram.publishCarouselMedia(input.igUserId, input.accessToken, input.caption, input.mediaUrls, input.aiLabel);
    }
    return instagram.publishMedia(input.igUserId, input.accessToken, input.caption, input.mediaUrl, input.isVideo, input.aiLabel);
  }
  const flow: Flow = {
    call,
    input,
    apiVersion: InstagramService.getApiVersion(),
    captionHash: captionHashOf(input.caption),
  };
  const resume = call.resumeFor(input.igUserId);
  const key = flightKey(input.igUserId, resume === null ? flow.captionHash : resume.id);
  const existing = inFlight.get(key);
  if (existing !== undefined) {
    if (resume !== null) throw parked(flow, resume, 60);
    if (retriedAfterFlight) throw new Error(`${LABEL} publish is already in flight for this account`);
    await existing.catch(() => undefined);
    return publishInstagramAccountOnce(call, input, true);
  }
  flow.noteContainer = (creationId) => {
    inFlight.set(flightKey(input.igUserId, creationId), tracked);
  };
  const tracked = runFlow(flow).finally(() => {
    for (const [entryKey, entry] of inFlight) {
      if (entry === tracked) inFlight.delete(entryKey);
    }
  });
  inFlight.set(key, tracked);
  return tracked;
}
