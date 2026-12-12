import type { PostEngineerClient } from './client.js';
import { completeVideoUpload, createVideoUpload } from './client-publish-uploaded.js';
import { parseContractResponse } from './contract-response.js';
import { mintPersonaPhotoUpload as mintPersonaPhotoUploadContract } from './contracts/personas.js';

const PUT_TIMEOUT_MS = 600_000;

export type SignedUploadTarget = 'media' | 'persona_photo';

async function mintLink(
  client: PostEngineerClient,
  target: SignedUploadTarget,
  contentType: string,
  sizeBytes: number,
): Promise<{ uploadId: string; signedUrl: string }> {
  if (target === 'media') return createVideoUpload(client, { contentType, sizeBytes });
  const raw = await client.request(
    '/api/persona/photo-upload-url',
    { method: 'POST', headers: client.getHeaders(), body: JSON.stringify({ contentType, sizeBytes }) },
    'create persona photo upload',
  );
  return parseContractResponse(mintPersonaPhotoUploadContract, raw);
}

async function putToSignedUrl(signedUrl: string, contentType: string, bytes: Uint8Array): Promise<void> {
  let response: Response;
  try {
    response = await fetch(signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: new Blob([new Uint8Array(bytes)], { type: contentType }),
      signal: AbortSignal.timeout(PUT_TIMEOUT_MS),
    });
  } catch {
    throw new Error('Failed to upload the file to storage: the request did not complete.');
  }
  await response.body?.cancel();
  if (!response.ok) throw new Error(`Failed to upload the file to storage: HTTP ${response.status}.`);
}

export async function uploadBytes(
  client: PostEngineerClient,
  target: SignedUploadTarget,
  contentType: string,
  bytes: Uint8Array,
): Promise<string> {
  const minted = await mintLink(client, target, contentType, bytes.byteLength);
  await putToSignedUrl(minted.signedUrl, contentType, bytes);
  await completeVideoUpload(client, minted.uploadId);
  return minted.uploadId;
}
