import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { touchSocialAccountAfterPublish } from '@/lib/upload/touch-social-account';
import { attemptFirstComment, readFirstCommentField } from '@/lib/first-comment/attempt';
import { postBlueskyFirstComment } from '@/lib/first-comment/bluesky';
import type { FirstCommentWarningCode } from '@/lib/contracts/first-comment';
import { accountFailure } from '@/lib/upload/account-error';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import {
  BLUESKY_VIDEO_MAX_BYTES,
  BlueskyError,
  loginToBlueskySession,
  truncateBlueskyCaption,
  validateVideoForBluesky,
  type BlueskySession,
} from '@/lib/bluesky';
import { rememberDeadCredential, reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { detectPublishMedia } from '@/lib/upload/publish-media-file';
import { outboundFetch, OUTBOUND_UPLOAD_TIMEOUT_MS } from '@/lib/outbound-fetch';
import { logger } from '@/lib/logger';
import { scrubErrorText } from '@/lib/scrub-error-text';
import {
  blueskyHttpError,
  cleanUpstreamText,
  readXrpcErrorBody,
  upstreamFailure,
  type UpstreamFailure,
} from '@/lib/upload/bluesky-upstream';
import {
  publishCallOf,
  remoteAccountResult,
  remoteCallFor,
  runRemoteSteps,
  type PendingRemote,
  type PublishCall,
} from '@/lib/upload/remote-work';

const VIDEO_SERVICE = 'https://video.bsky.app';
const BSKY_SERVICE = 'https://bsky.social';
const POLL_INTERVAL_MS = 1_000;
const POLL_MAX_MS = 60_000;
const BLUESKY_IMAGE_MAX_BYTES = 1_000_000;

class BlueskyRecordUnknownError extends BlueskyError {
  constructor(message: string) {
    super('post_failed', message);
  }
}

interface BlueskyAccountResult {
  accountId: string;
  success: boolean;
  postId?: string;
  error?: string;
  errorCode?: string;
  detail?: string;
  retryAfterSeconds?: number;
  remoteTerminal?: boolean;
  warnings?: FirstCommentWarningCode[];
  pendingRemote?: PendingRemote;
}

export interface BlueskyUploadResponse {
  success: boolean;
  results: BlueskyAccountResult[];
}

interface BlueskyPostRecord {
  $type: 'app.bsky.feed.post';
  text: string;
  createdAt: string;
  langs: string[];
  embed:
    | {
      $type: 'app.bsky.embed.video';
      video: unknown;
      aspectRatio?: { width: number; height: number };
    }
    | { $type: 'app.bsky.embed.images'; images: { alt: string; image: unknown }[] };
}

type BlueskyPrimary =
  | { ok: true; image: Awaited<ReturnType<typeof detectPublishMedia>> }
  | { ok: false; error: string };

async function validateBlueskyPrimary(formData: FormData, rawFile: File): Promise<BlueskyPrimary> {
  if (rawFile.size > BLUESKY_VIDEO_MAX_BYTES) {
    return { ok: false, error: 'Bluesky video limit is 100MB.' };
  }
  const media = await detectPublishMedia(rawFile);
  const image = media !== null && media.kind === 'image' ? media : null;
  if (image !== null && rawFile.size > BLUESKY_IMAGE_MAX_BYTES) {
    return { ok: false, error: 'Image exceeds the Bluesky 1 MB limit' };
  }
  if (image === null) {
    const validation = validateVideoForBluesky({
      sizeBytes: rawFile.size,
      durationSeconds: Number(formData.get('durationSeconds') ?? 0),
      mimeType: rawFile.type || 'video/mp4',
    });
    if (!validation.ok) return { ok: false, error: validation.reason };
  }
  return { ok: true, image };
}

type BlueskyExtraImages =
  | { ok: true; images: { file: File; mimeType: string }[] }
  | { ok: false; error: string };

async function collectBlueskyExtraImages(formData: FormData, primaryIsImage: boolean): Promise<BlueskyExtraImages> {
  const extraFiles = formData.getAll('video').filter((entry): entry is File => entry instanceof File).slice(1);
  if (extraFiles.length === 0) return { ok: true, images: [] };
  if (!primaryIsImage) return { ok: false, error: 'Carousel posts accept images only' };
  const images: { file: File; mimeType: string }[] = [];
  for (const extra of extraFiles) {
    const extraMedia = await detectPublishMedia(extra);
    if (extraMedia === null || extraMedia.kind !== 'image') {
      return { ok: false, error: 'Carousel posts accept images only' };
    }
    if (extra.size > BLUESKY_IMAGE_MAX_BYTES) {
      return { ok: false, error: 'Image exceeds the Bluesky 1 MB limit' };
    }
    images.push({ file: extra, mimeType: extraMedia.contentType });
  }
  return { ok: true, images };
}

export async function handleBlueskyUpload(
  formData: FormData,
  ownerUserId: string,
  waits?: PublishCall | AbortSignal,
): Promise<BlueskyUploadResponse> {
  const call = publishCallOf(waits);
  const dids = getAccountIdsFromFormData(formData, 'did');
  const firstComment = readFirstCommentField(formData);
  if (!firstComment.ok) {
    return { success: false, results: [accountFailure('', firstComment.error, 'content_rejected')] };
  }
  const captionRaw = formData.get('caption');
  const rawFile = formData.get('video');

  if (dids.length === 0) {
    return { success: false, results: [accountFailure('', 'At least one Bluesky did is required', 'content_rejected')] };
  }
  if (typeof captionRaw !== 'string' || captionRaw.trim() === '') {
    return { success: false, results: [accountFailure('', 'Caption is required', 'content_rejected')] };
  }
  if (!(rawFile instanceof File)) {
    return { success: false, results: [accountFailure('', 'A video or image file is required', 'content_rejected')] };
  }

  const primary = await validateBlueskyPrimary(formData, rawFile);
  if (!primary.ok) {
    return { success: false, results: [accountFailure('', primary.error, 'content_rejected')] };
  }
  const image = primary.image;

  const caption = truncateBlueskyCaption(captionRaw.trim());
  const mimeType = image !== null ? image.contentType : rawFile.type || 'video/mp4';

  const extras = await collectBlueskyExtraImages(formData, image !== null);
  if (!extras.ok) {
    return { success: false, results: [accountFailure('', extras.error, 'content_rejected')] };
  }
  const extraImages = extras.images;

  const results: BlueskyAccountResult[] = [];
  for (const did of dids) {
    results.push(await publishAccount({
      ownerUserId,
      did,
      caption,
      file: rawFile,
      mimeType,
      extraImages,
      kind: image !== null ? 'image' : 'video',
      firstCommentText: firstComment.text,
      call,
    }));
  }

  return { success: results.some((result) => result.success), results };
}

interface BlueskyAccountInput {
  ownerUserId: string;
  did: string;
  caption: string;
  file: File;
  mimeType: string;
  extraImages: { file: File; mimeType: string }[];
  kind: 'video' | 'image';
  firstCommentText: string | null;
  call: PublishCall | undefined;
}

async function publishAccount(input: BlueskyAccountInput): Promise<BlueskyAccountResult> {
  const supabase = createSupabaseServiceClient();
  const { did, ownerUserId } = input;
  try {
    const { tokens } = await getSocialAccountTokens(supabase, ownerUserId, 'bluesky', did);
    const appPassword = tokens.access_token;
    const handle = typeof tokens.handle === 'string' ? tokens.handle : did;
    if (typeof appPassword !== 'string' || appPassword === '') {
      rememberDeadCredential('bluesky', did, ownerUserId);
      return accountFailure(did, 'Bluesky credential not found', 'token_missing');
    }

    const published = await publishToBluesky({
      appPassword,
      handle,
      did,
      caption: input.caption,
      file: input.file,
      mimeType: input.mimeType,
      extraImages: input.extraImages,
      kind: input.kind,
    }, input.call);

    await touchSocialAccountAfterPublish(
      '[publish-bluesky] last_used_at touch failed after publishing',
      supabase,
      ownerUserId,
      'bluesky',
      did,
    );
    return {
      accountId: did,
      success: true,
      postId: published.uri,
      ...(await attemptFirstComment({ provider: 'bluesky', accountId: did, text: input.firstCommentText }, async (text) => {
        await postBlueskyFirstComment({
          accessJwt: published.accessJwt,
          did: published.did,
          post: { uri: published.uri, cid: published.cid },
          text,
          signal: input.call?.signal,
        });
        return 'posted';
      })),
    };
  } catch (error) {
    const remote = remoteAccountResult(did, error);
    if (remote !== null) return remote;
    reportAccountUnauthorized('bluesky', did, ownerUserId, error);
    return accountFailure(did, error, error instanceof BlueskyRecordUnknownError ? 'publish_unknown' : undefined);
  }
}

async function getServiceToken(accessJwt: string, pdsHost: string, signal?: AbortSignal): Promise<string> {
  const url = new URL(`${BSKY_SERVICE}/xrpc/com.atproto.server.getServiceAuth`);
  url.searchParams.set('aud', `did:web:${pdsHost}`);
  url.searchParams.set('lxm', 'com.atproto.repo.uploadBlob');
  const response = await outboundFetch(url, {
    headers: { Authorization: `Bearer ${accessJwt}` },
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) {
    throw await blueskyHttpError('service auth', 'upload_failed', `Bluesky service auth failed (${response.status})`, response);
  }
  const body = (await response.json().catch(() => ({}))) as { token?: unknown };
  if (typeof body.token !== 'string' || body.token === '') {
    throw await blueskyHttpError('service auth', 'upload_failed', `Bluesky service auth failed (${response.status})`, response, {
      message: 'response carried no service token',
    });
  }
  return body.token;
}

async function uploadVideoBlob(
  args: {
    accessJwt: string;
    pdsHost: string;
    did: string;
    file: File;
    mimeType: string;
    filename: string;
    signal?: AbortSignal;
  },
): Promise<string> {
  const serviceToken = await getServiceToken(args.accessJwt, args.pdsHost, args.signal);

  const uploadUrl = new URL(`${VIDEO_SERVICE}/xrpc/app.bsky.video.uploadVideo`);
  uploadUrl.searchParams.set('did', args.did);
  uploadUrl.searchParams.set('name', args.filename);

  const uploadResponse = await outboundFetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${serviceToken}`,
      'Content-Type': args.mimeType,
      'Content-Length': String(args.file.size),
    },
    body: args.file,
    ...(args.signal === undefined ? {} : { signal: args.signal }),
  }, OUTBOUND_UPLOAD_TIMEOUT_MS);

  const uploadBody = (await uploadResponse.json().catch(() => ({}))) as {
    jobId?: string;
    error?: unknown;
    message?: unknown;
  };
  if (!uploadResponse.ok || !uploadBody.jobId) {
    throw await blueskyHttpError(
      'video upload',
      'upload_failed',
      `Bluesky video upload failed (${uploadResponse.status})`,
      uploadResponse,
      uploadResponse.ok && cleanUpstreamText(uploadBody.message) === ''
        ? { ...uploadBody, message: 'response carried no job id' }
        : uploadBody,
    );
  }
  return uploadBody.jobId;
}

const JOB_FAILED_RETRY_AFTER_SECONDS = 2 * 60 * 60;

type VideoJobRead =
  | { state: 'processing'; pollError?: UpstreamFailure }
  | { state: 'failed'; detail?: string }
  | { state: 'ready'; blob: unknown };

function jobFailureDetail(job: { error?: unknown; message?: unknown } | undefined): string | undefined {
  const parts = [job?.error, job?.message]
    .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
    .map((value) => value.trim());
  if (parts.length === 0) return undefined;
  return scrubErrorText(parts.join(': '), 300);
}

function jobFailedError(detail: string | undefined): BlueskyError {
  logger.warn('[bluesky] video job failed', {
    provider: 'bluesky',
    reason: detail ?? 'JOB_STATE_FAILED without upstream error',
  });
  return new BlueskyError('processing_failed', 'Bluesky video processing failed', {
    ...(detail === undefined ? {} : { detail, cause: detail }),
    retryAfterSeconds: JOB_FAILED_RETRY_AFTER_SECONDS,
    remoteTerminal: true,
  });
}

async function readVideoJob(accessJwt: string, jobId: string): Promise<VideoJobRead> {
  const statusUrl = new URL(`${VIDEO_SERVICE}/xrpc/app.bsky.video.getJobStatus`);
  statusUrl.searchParams.set('jobId', jobId);
  const statusResponse = await outboundFetch(statusUrl, {
    headers: { Authorization: `Bearer ${accessJwt}` },
  });
  if (!statusResponse.ok) {
    const pollError = upstreamFailure('video job status poll', statusResponse, await readXrpcErrorBody(statusResponse));
    logger.warn('[bluesky] video job status poll failed', {
      provider: 'bluesky',
      status: statusResponse.status,
      detail: pollError.detail,
    });
    return { state: 'processing', pollError };
  }
  const status = (await statusResponse.json().catch(() => ({}))) as {
    jobStatus?: { state?: string; blob?: unknown; error?: unknown; message?: unknown };
  };
  const job = status.jobStatus;
  if (job?.blob !== undefined && job.blob !== null) return { state: 'ready', blob: job.blob };
  if (job?.state === 'JOB_STATE_FAILED') {
    const detail = jobFailureDetail(job);
    return detail === undefined ? { state: 'failed' } : { state: 'failed', detail };
  }
  return { state: 'processing' };
}

async function awaitVideoJob(accessJwt: string, jobId: string): Promise<unknown> {
  const deadline = Date.now() + POLL_MAX_MS;
  let lastPollError: UpstreamFailure | undefined;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    const job = await readVideoJob(accessJwt, jobId);
    if (job.state === 'ready') return job.blob;
    if (job.state === 'failed') throw jobFailedError(job.detail);
    lastPollError = job.pollError;
  }
  throw new BlueskyError(
    lastPollError?.status === 429 ? 'rate_limited' : 'processing_failed',
    'Bluesky video processing timed out',
    lastPollError ?? { detail: `video job: still processing after ${POLL_MAX_MS / 1000} seconds` },
  );
}

async function uploadImageBlob(
  accessJwt: string,
  file: File,
  mimeType: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const response = await outboundFetch(`${BSKY_SERVICE}/xrpc/com.atproto.repo.uploadBlob`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessJwt}`,
      'Content-Type': mimeType,
      'Content-Length': String(file.size),
    },
    body: file,
    ...(signal === undefined ? {} : { signal }),
  }, OUTBOUND_UPLOAD_TIMEOUT_MS);
  if (!response.ok) {
    throw await blueskyHttpError('image upload', 'upload_failed', `Bluesky image upload failed (${response.status})`, response);
  }
  const body = (await response.json().catch(() => ({}))) as { blob?: unknown };
  if (body.blob === undefined || body.blob === null) {
    throw new BlueskyError('upload_failed', 'Bluesky image upload returned no blob', {
      status: response.status,
      detail: `image upload: HTTP ${response.status} response carried no blob`,
    });
  }
  return body.blob;
}

interface BlueskyPublishArgs {
  appPassword: string;
  handle: string;
  did: string;
  caption: string;
  file: File;
  mimeType: string;
  extraImages?: { file: File; mimeType: string }[];
  kind: 'video' | 'image';
  signal?: AbortSignal;
}

type BlueskyPublished = { uri: string; cid: string; accessJwt: string; did: string };
type BlueskyRecord = { uri: string; cid: string };

async function openSession(args: BlueskyPublishArgs): Promise<BlueskySession> {
  const session = await loginToBlueskySession(args.handle, args.appPassword);
  if (session.emailConfirmed === false) {
    throw new BlueskyError('email_not_verified', 'Bluesky email is not verified.');
  }
  return session;
}

async function createRecord(
  session: BlueskySession,
  caption: string,
  embed: BlueskyPostRecord['embed'],
  signal?: AbortSignal,
): Promise<BlueskyRecord> {
  const record: BlueskyPostRecord = {
    $type: 'app.bsky.feed.post',
    text: caption,
    createdAt: new Date().toISOString(),
    langs: ['pt'],
    embed,
  };

  const postUrl = `${BSKY_SERVICE}/xrpc/com.atproto.repo.createRecord`;
  const postResponse = await outboundFetch(postUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.accessJwt}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      repo: session.did,
      collection: 'app.bsky.feed.post',
      record,
    }),
    ...(signal === undefined ? {} : { signal }),
  });
  if (!postResponse.ok) {
    throw await blueskyHttpError('post', 'post_failed', `Bluesky post failed (${postResponse.status})`, postResponse);
  }
  const postBody = (await postResponse.json().catch(() => ({}))) as { uri?: unknown; cid?: unknown };
  if (
    typeof postBody.uri !== 'string' ||
    postBody.uri === '' ||
    typeof postBody.cid !== 'string' ||
    postBody.cid === ''
  ) {
    throw new BlueskyRecordUnknownError('Bluesky createRecord returned no post uri or cid');
  }
  return { uri: postBody.uri, cid: postBody.cid };
}

async function publishImage(args: BlueskyPublishArgs): Promise<BlueskyPublished> {
  const session = await openSession(args);
  const images: { alt: string; image: unknown }[] = [];
  images.push({ alt: '', image: await uploadImageBlob(session.accessJwt, args.file, args.mimeType, args.signal) });
  for (const extra of args.extraImages ?? []) {
    images.push({ alt: '', image: await uploadImageBlob(session.accessJwt, extra.file, extra.mimeType, args.signal) });
  }
  const record = await createRecord(session, args.caption, {
    $type: 'app.bsky.embed.images',
    images,
  }, args.signal);
  return { ...record, accessJwt: session.accessJwt, did: session.did };
}

async function startVideoJob(session: BlueskySession, args: BlueskyPublishArgs): Promise<string> {
  return uploadVideoBlob({
    accessJwt: session.accessJwt,
    pdsHost: session.pdsHost,
    did: session.did,
    file: args.file,
    mimeType: args.mimeType,
    filename: 'video.mp4',
    ...(args.signal === undefined ? {} : { signal: args.signal }),
  });
}

async function publishVideo(args: BlueskyPublishArgs, call: PublishCall | undefined): Promise<BlueskyPublished> {
  if (call === undefined) {
    const session = await openSession(args);
    const blob = await awaitVideoJob(session.accessJwt, await startVideoJob(session, args));
    const record = await createRecord(session, args.caption, { $type: 'app.bsky.embed.video', video: blob }, args.signal);
    return { ...record, accessJwt: session.accessJwt, did: session.did };
  }
  return runRemoteSteps<BlueskyPublished, unknown>(remoteCallFor(call, args.did), {
    label: 'Bluesky video job',
    create: async () => startVideoJob(await openSession(args), args),
    check: async (jobId) => {
      const job = await readVideoJob((await openSession(args)).accessJwt, jobId);
      if (job.state === 'failed') throw jobFailedError(job.detail);
      if (job.state === 'ready') return { state: 'ready', data: job.blob };
      return job.pollError === undefined
        ? { state: 'processing' }
        : { state: 'processing', ...job.pollError };
    },
    finish: async (_jobId, blob) => {
      const session = await openSession(args);
      const record = await createRecord(session, args.caption, { $type: 'app.bsky.embed.video', video: blob }, args.signal);
      return { ...record, accessJwt: session.accessJwt, did: session.did };
    },
  });
}

async function publishToBluesky(args: BlueskyPublishArgs, call: PublishCall | undefined): Promise<BlueskyPublished> {
  const publishArgs: BlueskyPublishArgs = call === undefined ? args : { ...args, signal: call.signal };
  return publishArgs.kind === 'image' ? publishImage(publishArgs) : publishVideo(publishArgs, call);
}
