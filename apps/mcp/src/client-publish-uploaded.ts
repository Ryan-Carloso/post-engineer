import type { PostEngineerClient } from './client.js';
import type {
  CompletedVideoUpload,
  MintedVideoUpload,
  PublishUploadedVideoInput,
  QueuedPublishResult,
} from './client-types.js';
import { parseContractResponse } from './contract-response.js';
import {
  MintVideoUploadBodySchema,
  completeVideoUpload as completeVideoUploadContract,
  mintVideoUpload as mintVideoUploadContract,
  publishUploadedVideo as publishUploadedVideoContract,
} from './contracts/videos.js';
import { requireDirectPublishFields } from './direct-publish-form.js';
import { isSocialProvider, SOCIAL_PROVIDERS } from './contracts/providers.js';

const UPLOAD_TIMEOUT_MS = 120_000;

export async function createVideoUpload(
  client: PostEngineerClient,
  input: { contentType: string; sizeBytes: number },
): Promise<MintedVideoUpload> {
  const body = MintVideoUploadBodySchema.safeParse(input);
  if (!body.success) {
    throw new Error(body.error.issues[0]?.message ?? 'Invalid upload request.');
  }
  const raw = await client.request(
    '/api/videos/upload-url',
    {
      method: 'POST',
      headers: client.getHeaders(),
      body: JSON.stringify({ contentType: input.contentType, sizeBytes: input.sizeBytes }),
    },
    'create video upload',
  );
  const parsed = parseContractResponse(mintVideoUploadContract, raw);
  return {
    uploadId: parsed.uploadId,
    signedUrl: parsed.signedUrl,
    token: parsed.token,
    expiresAt: parsed.expiresAt,
    maxBytes: parsed.maxBytes,
  };
}

export async function completeVideoUpload(
  client: PostEngineerClient,
  uploadId: string,
): Promise<CompletedVideoUpload> {
  if (uploadId.trim().length === 0) {
    throw new Error('uploadId is required.');
  }
  const raw = await client.request(
    `/api/videos/uploads/${encodeURIComponent(uploadId)}/complete`,
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify({}) },
    'complete video upload',
    UPLOAD_TIMEOUT_MS,
  );
  return parseContractResponse(completeVideoUploadContract, raw);
}

export async function publishUploadedVideo(
  client: PostEngineerClient,
  input: PublishUploadedVideoInput,
): Promise<QueuedPublishResult> {
  if (!isSocialProvider(input.provider)) {
    throw new Error(`provider must be one of: ${SOCIAL_PROVIDERS.join(', ')}.`);
  }
  if (input.uploadId.trim().length === 0) {
    throw new Error('uploadId is required.');
  }
  if (input.accountIds.length === 0) {
    throw new Error('At least one account ID is required.');
  }
  const fields = requireDirectPublishFields(input);
  const body: Record<string, unknown> = {
    personaId: input.personaId.trim(),
    uploadId: input.uploadId,
    provider: input.provider,
    accountIds: input.accountIds,
  };
  if (fields.title !== '') body.title = fields.title;
  if (fields.description !== '') body.description = fields.description;
  if (fields.caption !== '') body.caption = fields.caption;
  if (fields.boardId !== '') body.boardId = fields.boardId;
  if (fields.tags.length > 0) body.tags = fields.tags;
  if (fields.privacyStatus !== '') body.privacyStatus = fields.privacyStatus;
  if (fields.firstComment !== '') body.firstComment = fields.firstComment;

  const raw: unknown = await client.request(
    '/api/videos/publish-by-id',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify(body) },
    'publish uploaded video',
    UPLOAD_TIMEOUT_MS,
  );
  const parsed = parseContractResponse(publishUploadedVideoContract, raw);
  return { success: parsed.success, status: parsed.status, provider: parsed.provider, slot: parsed.slot, logId: parsed.logId };
}
