import { extname } from 'node:path';
import { readBoundedRegularFile } from './bounded-file-read.js';
import type { PostEngineerClient } from './client.js';
import type { PublishVideoDirectInput, QueuedPublishResult } from './client-types.js';
import { publishUploadedVideo } from './client-publish-uploaded.js';
import { isSocialProvider, SOCIAL_PROVIDERS } from './contracts/providers.js';
import { requireDirectPublishFields } from './direct-publish-form.js';
import { getErrorMessage, VideoTooLargeError } from './errors.js';
import { MAX_UPLOAD_VIDEO_BYTES } from './limits.js';
import { uploadBytes } from './signed-upload.js';

function mimeTypeForVideoPath(path: string): string {
  const extension = extname(path).toLowerCase();
  if (extension === '.mp4') return 'video/mp4';
  if (extension === '.mov') return 'video/quicktime';
  throw new Error(
    `Unsupported video extension "${extension || '(none)'}": use MP4 or MOV.`,
  );
}

async function readVideoFile(path: string): Promise<Uint8Array> {
  let read;
  try {
    read = await readBoundedRegularFile(path, MAX_UPLOAD_VIDEO_BYTES);
  } catch (error) {
    throw new Error(`Failed to read video "${path}": ${getErrorMessage(error)}`);
  }
  if (read.status === 'not-file') throw new Error(`Video "${path}" is not a regular file.`);
  if (read.status === 'too-large') throw new VideoTooLargeError(path, read.sizeBytes);
  if (read.buffer.length === 0) {
    throw new Error(`Video "${path}" is empty.`);
  }
  return new Uint8Array(read.buffer);
}

export async function publishVideoDirect(
  client: PostEngineerClient,
  input: PublishVideoDirectInput,
): Promise<QueuedPublishResult> {
  if (!isSocialProvider(input.provider)) {
    throw new Error(`provider must be one of: ${SOCIAL_PROVIDERS.join(', ')}.`);
  }
  if (input.accountIds.length === 0) {
    throw new Error('At least one account ID is required.');
  }
  requireDirectPublishFields(input);
  const contentType = mimeTypeForVideoPath(input.videoPath);
  const bytes = await readVideoFile(input.videoPath);
  const uploadId = await uploadBytes(client, 'media', contentType, bytes);
  return publishUploadedVideo(client, {
    personaId: input.personaId,
    provider: input.provider,
    uploadId,
    accountIds: input.accountIds,
    title: input.title,
    description: input.description,
    tags: input.tags,
    privacyStatus: input.privacyStatus,
    caption: input.caption,
    boardId: input.boardId,
    firstComment: input.firstComment,
  });
}
