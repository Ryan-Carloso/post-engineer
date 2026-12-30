import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PostEngineerClient } from '../client.js';
import { handlePublishExisting } from '../tools-publish-existing.js';

vi.mock('../analytics.js', () => ({
  mcpTelemetryHeaders: () => ({}),
  withTelemetryHeaders: (_headers: unknown, run: () => Promise<unknown>) => run(),
  withToolCall: (_tool: string, _action: string, run: () => Promise<unknown>) => run(),
  withTracking: (_toolName: string, handler: (args: unknown) => Promise<unknown>) => async (args: unknown) => handler(args),
}));

const UPLOAD_ID = '44444444-4444-4444-8444-444444444444';
const PERSONA_ID = '33333333-3333-4333-8333-333333333333';
const SIGNED_URL = 'https://r2.test/videos/u/direct-uploads/x.png?X-Amz-Signature=secret';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1]);

let dir: string;
let imagePath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pe-mcp-image-'));
  imagePath = join(dir, 'sunset.png');
  await writeFile(imagePath, PNG);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

function fakeClient(putStatus: number) {
  const put = vi.fn(async () => new Response(null, { status: putStatus }));
  vi.stubGlobal('fetch', put);
  const request = vi.fn(async (path: string, _init?: unknown): Promise<unknown> => {
    if (path === '/api/videos/upload-url') {
      return { success: true, uploadId: UPLOAD_ID, signedUrl: SIGNED_URL, token: 't', storagePath: 'u/direct-uploads/x.png', expiresAt: '2026-12-11T10:15:00.000Z', maxBytes: 8 * 1024 * 1024 };
    }
    if (path === `/api/videos/uploads/${UPLOAD_ID}/complete`) {
      return { success: true, uploadId: UPLOAD_ID, status: 'ready', contentType: 'image/png', sizeBytes: PNG.length };
    }
    if (path === '/api/media/publish-existing') {
      return { success: true, mode: 'scheduled', replayed: false, schedule: { id: 'sched-1' }, slots: [{ id: 'slot-1', slot_at: '2026-12-20T20:00:00.000Z', title: 'T', status: 'ready' }] };
    }
    throw new Error(`unexpected request ${path}`);
  });
  const client = {
    request,
    getHeaders: () => ({ 'Content-Type': 'application/json' }),
    listSocialAccounts: vi.fn(async () => ({ authenticated: true, accounts: [{ provider: 'instagram', recordId: 'rec-2', igUserId: 'ig-1', username: 'maria' }] })),
    listPersonas: vi.fn(async () => ({ personas: [] })),
  } as unknown as PostEngineerClient;
  return { client, request, put };
}

const ARGS = {
  mediaKind: 'image' as const,
  accounts: ['ig-1'],
  personaId: PERSONA_ID,
  title: 'T',
  description: 'D',
  firstComment: 'First!',
  mode: 'scheduled' as const,
  publishAt: '2026-12-20T20:00:00',
  timezone: 'UTC',
  noPrompt: true,
};

describe('publish_existing with a local image', () => {
  it('sends the image by signed upload and publishes the upload, never base64', async () => {
    const { client, request, put } = fakeClient(200);
    const response = await handlePublishExisting(client, { ...ARGS, imagePath });
    expect(response.isError).not.toBe(true);
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      '/api/videos/upload-url',
      `/api/videos/uploads/${UPLOAD_ID}/complete`,
      '/api/media/publish-existing',
    ]);
    const mintBody = JSON.parse((request.mock.calls[0]?.[1] as { body: string }).body) as unknown;
    expect(mintBody).toEqual({ contentType: 'image/png', sizeBytes: PNG.length });
    expect(put).toHaveBeenCalledWith(SIGNED_URL, expect.objectContaining({ method: 'PUT', headers: { 'Content-Type': 'image/png' } }));
    const publishBody = JSON.parse((request.mock.calls[2]?.[1] as { body: string }).body) as { media: unknown };
    expect(publishBody.media).toEqual({ kind: 'upload', uploadId: UPLOAD_ID });
    expect(JSON.stringify(response)).not.toContain('X-Amz-Signature');
  });

  it('stops before publishing when storage refuses the bytes, without echoing the link', async () => {
    const { client, request } = fakeClient(403);
    const response = await handlePublishExisting(client, { ...ARGS, imagePath });
    expect(response.isError).toBe(true);
    expect(request.mock.calls.map(([path]) => path)).toEqual(['/api/videos/upload-url']);
    expect(JSON.stringify(response)).not.toContain('X-Amz-Signature');
  });

  it('reads every carousel image before uploading any of them', async () => {
    const { client, request, put } = fakeClient(200);
    const missing = join(dir, 'missing.png');
    const response = await handlePublishExisting(client, { ...ARGS, imagePaths: [imagePath, missing] });
    expect(response.isError).toBe(true);
    expect(request.mock.calls.map(([path]) => path)).toEqual([]);
    expect(put).not.toHaveBeenCalled();
  });

  it('uploads every imagePaths entry and publishes them as one carousel', async () => {
    const SECOND_ID = '55555555-5555-4555-8555-555555555555';
    const secondPath = join(dir, 'second.png');
    await writeFile(secondPath, PNG);
    const put = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', put);
    let mints = 0;
    const request = vi.fn(async (path: string, _init?: unknown): Promise<unknown> => {
      if (path === '/api/videos/upload-url') {
        mints += 1;
        const uploadId = mints === 1 ? UPLOAD_ID : SECOND_ID;
        return { success: true, uploadId, signedUrl: SIGNED_URL, token: 't', storagePath: 'u/direct-uploads/x.png', expiresAt: '2026-12-11T10:15:00.000Z', maxBytes: 8 * 1024 * 1024 };
      }
      if (path.startsWith('/api/videos/uploads/')) {
        return { success: true, uploadId: UPLOAD_ID, status: 'ready', contentType: 'image/png', sizeBytes: PNG.length };
      }
      if (path === '/api/media/publish-existing') {
        return { success: true, mode: 'scheduled', replayed: false, schedule: { id: 'sched-1' }, slots: [{ id: 'slot-1', slot_at: '2026-12-20T20:00:00.000Z', title: 'T', status: 'ready' }] };
      }
      throw new Error(`unexpected request ${path}`);
    });
    const client = {
      request,
      getHeaders: () => ({ 'Content-Type': 'application/json' }),
      listSocialAccounts: vi.fn(async () => ({ authenticated: true, accounts: [{ provider: 'instagram', recordId: 'rec-2', igUserId: 'ig-1', username: 'maria' }] })),
      listPersonas: vi.fn(async () => ({ personas: [] })),
    } as unknown as PostEngineerClient;
    const response = await handlePublishExisting(client, { ...ARGS, imagePaths: [imagePath, secondPath] });
    expect(response.isError).not.toBe(true);
    expect(put).toHaveBeenCalledTimes(2);
    const publishCall = request.mock.calls.find(([path]) => path === '/api/media/publish-existing');
    const publishBody = JSON.parse((publishCall?.[1] as { body: string }).body) as { media: unknown };
    expect(publishBody.media).toEqual({ kind: 'upload', uploadId: UPLOAD_ID, uploadIds: [UPLOAD_ID, SECOND_ID] });
  });
});
