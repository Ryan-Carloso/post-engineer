import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import type { PostEngineerClient } from '../client.js';
import { completeVideoUpload, createVideoUpload, publishUploadedVideo } from '../client-publish-uploaded.js';
import { publishVideoDirect } from '../client-publish-file.js';
import { PublishVideoDirectSchema } from '../publish-direct-shape.js';
import { ApiError } from '../errors.js';
import {
  CompleteVideoUploadSchema,
  CreateVideoUploadSchema,
  PublishUploadedVideoSchema,
} from '../publish-uploaded-shape.js';
import {
  handleCompleteVideoUpload,
  handleCreateVideoUpload,
  handlePublishUploadedVideo,
} from '../tools-publish-uploaded.js';
import { createPostEngineerMcpServer } from '../index.js';

vi.mock('../analytics.js', () => ({
  mcpTelemetryHeaders: () => ({}),
  withTelemetryHeaders: (_headers: unknown, run: () => Promise<unknown>) => run(),
  withToolCall: (_tool: string, _action: string, run: () => Promise<unknown>) => run(),
  withTracking: (_toolName: string, handler: (args: unknown) => Promise<unknown>) => async (args: unknown) =>
    handler(args),
}));

const PERSONA_ID = '33333333-3333-4333-8333-333333333333';
const POST_ID = '44444444-4444-4444-8444-444444444444';

function queued(provider: string) {
  return { success: true, status: 'queued', provider, slot: { id: POST_ID, slotAt: '2026-12-11T10:00:00.000Z', status: 'ready' }, logId: 'log-1' };
}

function fakeClient(request: ReturnType<typeof vi.fn>): PostEngineerClient {
  return {
    request,
    getHeaders: (includeContentType = true) =>
      includeContentType ? { 'Content-Type': 'application/json' } : {},
  } as unknown as PostEngineerClient;
}

describe('signed-upload schemas are JSON-only', () => {
  it('publish_uploaded_video takes an uploadId and rejects any path field', () => {
    const base = { provider: 'instagram' as const, personaId: PERSONA_ID, firstComment: 'First!', uploadId: '11111111-1111-4111-8111-111111111111', accountIds: ['ig-1'], caption: 'hi' };
    expect(PublishUploadedVideoSchema.safeParse(base).success).toBe(true);
    expect(PublishUploadedVideoSchema.safeParse({ ...base, videoPath: '/tmp/v.mp4' }).success).toBe(false);
    expect(PublishUploadedVideoSchema.safeParse({ ...base, videoPath: '/tmp/v.mp4' }).success).toBe(false);
  });

  it('publish_uploaded_video requires personaId and a first comment on comment networks', () => {
    const base = { provider: 'instagram' as const, personaId: PERSONA_ID, firstComment: 'First!', uploadId: '11111111-1111-4111-8111-111111111111', accountIds: ['ig-1'], caption: 'hi' };
    const { personaId: _personaId, ...noPersona } = base;
    const missingPersona = PublishUploadedVideoSchema.safeParse(noPersona);
    expect(missingPersona.success).toBe(false);
    expect(JSON.stringify(missingPersona.error?.issues)).toContain('personaId');
    expect(PublishUploadedVideoSchema.safeParse({ ...base, personaId: 'not-a-uuid' }).success).toBe(false);
    const { firstComment: _firstComment, ...noComment } = base;
    const missingComment = PublishUploadedVideoSchema.safeParse(noComment);
    expect(missingComment.success).toBe(false);
    expect(JSON.stringify(missingComment.error?.issues)).toContain('firstComment');
    expect(PublishUploadedVideoSchema.safeParse({ ...noComment, provider: 'pinterest', boardId: 'b1', title: 'Pin' }).success).toBe(true);
  });

  it('rejects text-only Blogger for uploads and direct files with guidance to publish_existing', () => {
    const uploaded = {
      provider: 'blogger' as const,
      personaId: PERSONA_ID,
      uploadId: '11111111-1111-4111-8111-111111111111',
      accountIds: ['blog-1'],
      title: 'T',
      description: 'D',
    };
    const uploadedResult = PublishUploadedVideoSchema.safeParse(uploaded);
    expect(uploadedResult.success).toBe(false);
    expect(JSON.stringify(uploadedResult.error?.issues)).toContain(
      'blogger publishes text only: use publish_video (action: publish_existing) with mediaKind text, title and description.',
    );
    const { uploadId: _uploadId, ...direct } = uploaded;
    const directResult = PublishVideoDirectSchema.safeParse({ ...direct, videoPath: '/tmp/clip.mp4' });
    expect(directResult.success).toBe(false);
    expect(JSON.stringify(directResult.error?.issues)).toContain(
      'blogger publishes text only: use publish_video (action: publish_existing) with mediaKind text, title and description.',
    );
  });

  it('requires title and description for uploads to title providers', () => {
    const base = {
      provider: 'rumble' as const,
      personaId: PERSONA_ID,
      uploadId: '11111111-1111-4111-8111-111111111111',
      accountIds: ['r-1'],
    };
    expect(PublishUploadedVideoSchema.safeParse(base).success).toBe(false);
    expect(PublishUploadedVideoSchema.safeParse({ ...base, title: ' ', description: 'D' }).success).toBe(false);
    expect(PublishUploadedVideoSchema.safeParse({ ...base, title: 'T', description: ' ' }).success).toBe(false);
    expect(PublishUploadedVideoSchema.safeParse({ ...base, title: 'T', description: 'D' }).success).toBe(true);
  });

  it('create_video_upload accepts video and JPEG/PNG types within the size ceiling', () => {
    expect(CreateVideoUploadSchema.safeParse({ contentType: 'video/mp4', sizeBytes: 10 }).success).toBe(true);
    expect(CreateVideoUploadSchema.safeParse({ contentType: 'image/png', sizeBytes: 10 }).success).toBe(true);
    expect(CreateVideoUploadSchema.safeParse({ contentType: 'image/jpeg', sizeBytes: 10 }).success).toBe(true);
    expect(CreateVideoUploadSchema.safeParse({ contentType: 'image/webp', sizeBytes: 10 }).success).toBe(false);
    expect(CreateVideoUploadSchema.safeParse({ contentType: 'video/mp4', sizeBytes: 0 }).success).toBe(false);
    expect(
      CreateVideoUploadSchema.safeParse({ contentType: 'video/mp4', sizeBytes: 3 * 1024 * 1024 * 1024 }).success,
    ).toBe(false);
  });

  it('complete_video_upload requires the uploadId', () => {
    expect(CompleteVideoUploadSchema.safeParse({ uploadId: '11111111-1111-4111-8111-111111111111' }).success).toBe(true);
    expect(CompleteVideoUploadSchema.safeParse({}).success).toBe(false);
    expect(CompleteVideoUploadSchema.safeParse({ uploadId: '11111111-1111-4111-8111-111111111111', path: '/tmp/v.mp4' }).success).toBe(false);
  });
});

describe('signed-upload client calls', () => {
  it('createVideoUpload posts JSON to the mint endpoint and narrows the reply', async () => {
    const request = vi.fn(async (_path: string, _init?: unknown) => ({
      success: true,
      uploadId: '11111111-1111-4111-8111-111111111111',
      signedUrl: 'https://storage.test/upload?token=t',
      token: 'tok',
      storagePath: 'user-1/direct-uploads/up-1.mp4',
      expiresAt: '2026-11-12T00:15:00.000Z',
      maxBytes: 209715200,
    }));
    const minted = await createVideoUpload(fakeClient(request), { contentType: 'video/mp4', sizeBytes: 42 });
    expect(minted.uploadId).toBe('11111111-1111-4111-8111-111111111111');
    expect(request.mock.calls[0]?.[0]).toBe('/api/videos/upload-url');
    expect(request.mock.calls[0]?.[1]).toMatchObject({ method: 'POST' });
  });

  it('createVideoUpload fails fast on a bad type or size before any fetch', async () => {
    const request = vi.fn(async (_path: string, _init?: unknown) => ({}));
    await expect(createVideoUpload(fakeClient(request), { contentType: 'image/webp', sizeBytes: 1 })).rejects.toThrow(
      /contentType/,
    );
    await expect(createVideoUpload(fakeClient(request), { contentType: 'image/png', sizeBytes: 8 * 1024 * 1024 + 1 })).rejects.toThrow(
      'Image is too large. Maximum is 8 MB.',
    );
    await expect(createVideoUpload(fakeClient(request), { contentType: 'video/mp4', sizeBytes: 0 })).rejects.toThrow(
      /sizeBytes/,
    );
    expect(request).not.toHaveBeenCalled();
  });

  it('completeVideoUpload posts to the per-upload complete endpoint', async () => {
    const request = vi.fn(async (_path: string, _init?: unknown) => ({
      success: true,
      uploadId: '11111111-1111-4111-8111-111111111111',
      status: 'ready',
      contentType: 'video/mp4',
      sizeBytes: 42,
    }));
    const completed = await completeVideoUpload(fakeClient(request), '11111111-1111-4111-8111-111111111111');
    expect(completed.status).toBe('ready');
    expect(request.mock.calls[0]?.[0]).toBe('/api/videos/uploads/11111111-1111-4111-8111-111111111111/complete');
    const call = request.mock.calls[0] as unknown as [string, unknown, string, number];
    expect(call[3]).toBe(120_000);
  });

  it('publishUploadedVideo posts JSON by id and returns the queued slot', async () => {
    const request = vi.fn(async (_path: string, _init?: unknown) => queued('instagram'));
    const result = await publishUploadedVideo(fakeClient(request), {
      provider: 'instagram',
      personaId: PERSONA_ID,
      firstComment: 'First!',
      uploadId: '11111111-1111-4111-8111-111111111111',
      accountIds: ['ig-1'],
      caption: 'hi',
    });
    expect(result).toEqual(queued('instagram'));
    const [path, init] = request.mock.calls[0] as unknown as [string, { body: string }];
    expect(path).toBe('/api/videos/publish-by-id');
    const body = JSON.parse(init.body) as Record<string, unknown>;
    expect(body).toMatchObject({ personaId: PERSONA_ID, firstComment: 'First!', uploadId: '11111111-1111-4111-8111-111111111111', provider: 'instagram', caption: 'hi' });
    expect(body).not.toHaveProperty('videoPath');
  });

  it('publishUploadedVideo refuses Blogger before any fetch and points at publish_existing', async () => {
    const request = vi.fn(async (_path: string, _init?: unknown) => ({}));
    await expect(
      publishUploadedVideo(fakeClient(request), {
        provider: 'blogger',
        personaId: PERSONA_ID,
        uploadId: '11111111-1111-4111-8111-111111111111',
        accountIds: ['blog-1'],
        title: 'T',
        description: 'D',
      }),
    ).rejects.toThrow(
      'blogger publishes text only: use publish_video (action: publish_existing) with mediaKind text, title and description.',
    );
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects a text-only Blogger provider in the uploaded tool handler before calling the API', async () => {
    const request = vi.fn(async (_path: string, _init?: unknown) => ({}));
    const response = await handlePublishUploadedVideo(fakeClient(request), {
      provider: 'blogger',
      personaId: PERSONA_ID,
      uploadId: '11111111-1111-4111-8111-111111111111',
      accountIds: ['blog-1'],
      title: 'T',
      description: 'D',
    });
    expect(response.isError).toBe(true);
    const block = response.content[0];
    expect(block?.type === 'text' && block.text).toContain('blogger publishes text only');
    expect(request).not.toHaveBeenCalled();
  });

  it('publishUploadedVideo fails fast on missing provider fields before any fetch', async () => {
    const request = vi.fn(async (_path: string, _init?: unknown) => ({}));
    await expect(
      publishUploadedVideo(fakeClient(request), { provider: 'youtube', personaId: PERSONA_ID, firstComment: 'First!', uploadId: '11111111-1111-4111-8111-111111111111', accountIds: ['c1'] }),
    ).rejects.toThrow(/title is required/);
    expect(request).not.toHaveBeenCalled();
  });

  it('createVideoUpload rejects a mint body that is missing a signed-upload field', async () => {
    const request = vi.fn(async () => ({ uploadId: '11111111-1111-4111-8111-111111111111' }));
    await expect(createVideoUpload(fakeClient(request), { contentType: 'video/quicktime', sizeBytes: 8 })).rejects.toThrow(
      /Malformed response from POST \/api\/videos\/upload-url/,
    );
  });

  it('completeVideoUpload rejects a blank id and a body that is not ready', async () => {
    const request = vi.fn(async () => ({ uploadId: '11111111-1111-4111-8111-111111111111', status: 'pending', contentType: 'video/mp4', sizeBytes: 8 }));
    await expect(completeVideoUpload(fakeClient(request), '   ')).rejects.toThrow(/uploadId is required/);
    expect(request).not.toHaveBeenCalled();
    await expect(completeVideoUpload(fakeClient(request), '11111111-1111-4111-8111-111111111111')).rejects.toThrow(/Malformed response from POST \/api\/videos\/uploads\/:uploadId\/complete/);
  });

  it('publishUploadedVideo rejects the old per-account answer and a slot that is not ready', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({ success: true, provider: 'instagram', results: [{ accountId: 'ig-1', success: true }], successCount: 1, logId: 'log-1' })
      .mockResolvedValueOnce({ ...queued('instagram'), slot: { id: POST_ID, slotAt: 'x', status: 'published' } });
    const input = { provider: 'instagram' as const, personaId: PERSONA_ID, firstComment: 'First!', uploadId: '11111111-1111-4111-8111-111111111111', accountIds: ['ig-1'], caption: 'hi' };
    await expect(publishUploadedVideo(fakeClient(request), input)).rejects.toThrow(/Malformed response from POST \/api\/videos\/publish-by-id/);
    await expect(publishUploadedVideo(fakeClient(request), input)).rejects.toThrow(/Malformed response from POST \/api\/videos\/publish-by-id/);
  });

  it('publishUploadedVideo rejects a malformed body, a bad provider, and empty ids', async () => {
    const request = vi.fn(async (): Promise<unknown> => ({ success: true }));
    await expect(
      publishUploadedVideo(fakeClient(request), { provider: 'instagram', personaId: PERSONA_ID, firstComment: 'First!', uploadId: '11111111-1111-4111-8111-111111111111', accountIds: ['ig-1'], caption: 'hi' }),
    ).rejects.toThrow(/Malformed response from POST \/api\/videos\/publish-by-id/);
    request.mockResolvedValueOnce({ success: true, status: 'queued', slot: null });
    await expect(
      publishUploadedVideo(fakeClient(request), { provider: 'instagram', personaId: PERSONA_ID, firstComment: 'First!', uploadId: '11111111-1111-4111-8111-111111111111', accountIds: ['ig-1'], caption: 'hi' }),
    ).rejects.toThrow(/Malformed response from POST \/api\/videos\/publish-by-id/);
    const idle = vi.fn(async () => ({}));
    await expect(
      publishUploadedVideo(fakeClient(idle), { provider: 'tiktok' as 'instagram', personaId: PERSONA_ID, firstComment: 'First!', uploadId: '11111111-1111-4111-8111-111111111111', accountIds: ['ig-1'], caption: 'hi' }),
    ).rejects.toThrow(/provider must be one of/);
    await expect(
      publishUploadedVideo(fakeClient(idle), { provider: 'instagram', personaId: PERSONA_ID, firstComment: 'First!', uploadId: '   ', accountIds: ['ig-1'], caption: 'hi' }),
    ).rejects.toThrow(/uploadId is required/);
    await expect(
      publishUploadedVideo(fakeClient(idle), { provider: 'instagram', personaId: PERSONA_ID, firstComment: 'First!', uploadId: '11111111-1111-4111-8111-111111111111', accountIds: [], caption: 'hi' }),
    ).rejects.toThrow(/At least one account ID/);
    expect(idle).not.toHaveBeenCalled();
  });

  it('sends the provider fields that are present and omits the blank ones', async () => {
    const request = vi.fn(async (_path: string, _init?: { body?: string }) => queued('youtube'));
    await publishUploadedVideo(fakeClient(request), {
      provider: 'youtube',
      personaId: PERSONA_ID,
      firstComment: 'First!',
      uploadId: '11111111-1111-4111-8111-111111111111',
      accountIds: ['c1'],
      title: 'Title',
      description: 'Description',
      tags: ['one'],
      privacyStatus: 'public',
    });
    await publishUploadedVideo(fakeClient(request), {
      provider: 'pinterest',
      personaId: PERSONA_ID,
      firstComment: 'First!',
      uploadId: '11111111-1111-4111-8111-111111111111',
      accountIds: ['pin-1'],
      title: 'Pin',
      description: 'About',
      boardId: 'board-1',
    });
    const bodies = request.mock.calls.map((call) => JSON.parse(call[1]?.body ?? '{}') as Record<string, unknown>);
    expect(bodies[0]).toMatchObject({ title: 'Title', description: 'Description', tags: ['one'], privacyStatus: 'public' });
    expect(bodies[0]).not.toHaveProperty('caption');
    expect(bodies[0]).not.toHaveProperty('boardId');
    expect(bodies[1]).toMatchObject({ title: 'Pin', description: 'About', boardId: 'board-1' });
    expect(bodies[1]).not.toHaveProperty('tags');
    expect(bodies[1]).not.toHaveProperty('privacyStatus');
  });
});

describe('publish_uploaded_video tool handler', () => {
  it('reports the queued slot and tells the agent to poll the post', async () => {
    const request = vi.fn(async (_path: string, _init?: unknown) => queued('instagram'));
    const response = await handlePublishUploadedVideo(fakeClient(request), {
      provider: 'instagram',
      personaId: PERSONA_ID,
      firstComment: 'First!',
      uploadId: '11111111-1111-4111-8111-111111111111',
      accountIds: ['ig-1'],
      caption: 'hi',
    });
    expect(response.isError).toBeUndefined();
    const block = response.content[0];
    expect(block?.type).toBe('text');
    if (block?.type !== 'text') return;
    expect(block.text).toContain(`Queued for instagram: postId ${POST_ID} is due now (status ready).`);
    expect(block.text).toContain(`poll posts (action: get, postId: ${POST_ID})`);
    expect(block.text).toContain('nothing is live yet');
    expect(block.text).not.toContain('published (');
    expect(JSON.parse(block.text.slice(block.text.indexOf('{')))).toEqual(queued('instagram'));
  });

  it('create and complete handlers return the library text', async () => {
    const request = vi.fn(async (path: string) => {
      if (path.includes('/complete')) {
        return { success: true, uploadId: '11111111-1111-4111-8111-111111111111', status: 'ready', contentType: 'video/mp4', sizeBytes: 8 };
      }
      return {
        success: true,
        uploadId: '11111111-1111-4111-8111-111111111111',
        signedUrl: 'https://storage.test/upload?token=t',
        token: 'tok',
        storagePath: 'user-1/direct-uploads/up-1.mp4',
        expiresAt: '2026-11-12T00:15:00.000Z',
        maxBytes: 8,
      };
    });
    const created = await handleCreateVideoUpload(fakeClient(request), { contentType: 'video/mp4', sizeBytes: 8 });
    const completed = await handleCompleteVideoUpload(fakeClient(request), { uploadId: '11111111-1111-4111-8111-111111111111' });
    expect(created.isError).toBeUndefined();
    expect(completed.isError).toBeUndefined();
    expect(created.content[0]).toMatchObject({ type: 'text' });
    expect(completed.content[0]).toMatchObject({ type: 'text' });
  });

  it('returns the machine code for an ApiError and the message otherwise', async () => {
    const coded = vi.fn(async () => {
      throw new ApiError('upload expired', 'UPLOAD_EXPIRED', 'uploadId', 410);
    });
    const codedResponse = await handlePublishUploadedVideo(fakeClient(coded), {
      provider: 'instagram',
      personaId: PERSONA_ID,
      firstComment: 'First!',
      uploadId: '11111111-1111-4111-8111-111111111111',
      accountIds: ['ig-1'],
      caption: 'hi',
    });
    expect(codedResponse.isError).toBe(true);
    const codedText = codedResponse.content[0];
    expect(codedText?.type === 'text' && codedText.text).toContain('"code":"UPLOAD_EXPIRED"');
    expect(codedText?.type === 'text' && codedText.text).toContain('"field":"uploadId"');

    const plain = vi.fn(async () => {
      throw new ApiError('upload expired', null, null);
    });
    const plainResponse = await handlePublishUploadedVideo(fakeClient(plain), {
      provider: 'instagram',
      personaId: PERSONA_ID,
      firstComment: 'First!',
      uploadId: '11111111-1111-4111-8111-111111111111',
      accountIds: ['ig-1'],
      caption: 'hi',
    });
    const plainText = plainResponse.content[0];
    expect(plainResponse.isError).toBe(true);
    expect(plainText?.type === 'text' && plainText.text).toBe('Error in publish_video · publish_upload: upload expired');

    const generic = vi.fn(async () => {
      throw new Error('network down');
    });
    const genericResponse = await handlePublishUploadedVideo(fakeClient(generic), {
      provider: 'instagram',
      personaId: PERSONA_ID,
      firstComment: 'First!',
      uploadId: '11111111-1111-4111-8111-111111111111',
      accountIds: ['ig-1'],
      caption: 'hi',
    });
    const genericText = genericResponse.content[0];
    expect(genericText?.type === 'text' && genericText.text).toBe('Error in publish_video · publish_upload: network down');
  });
});

describe('signed-upload tools on both transports', () => {
  async function listTools(transport: 'stdio' | 'http') {
    const server = createPostEngineerMcpServer({} as unknown as PostEngineerClient, transport);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const { tools } = await client.listTools();
      return tools;
    } finally {
      await client.close();
    }
  }

  it('exposes the JSON-only publish-by-id flow on http with no path field', async () => {
    const tools = await listTools('http');
    const publish = tools.find((t) => t.name === 'publish_video');
    expect((publish?.inputSchema.properties as { action: { enum: string[] } }).action.enum).toEqual(['create_upload', 'complete_upload', 'publish_upload', 'publish_existing']);
    expect(publish?.inputSchema.properties).toHaveProperty('uploadId');
    expect(publish?.inputSchema.properties).not.toHaveProperty('videoPath');
    expect(publish?.inputSchema.properties).not.toHaveProperty('path');
  });

  it('keeps publishing a local file on stdio alongside the signed-upload flow', async () => {
    const publish = (await listTools('stdio')).find((t) => t.name === 'publish_video');
    expect((publish?.inputSchema.properties as { action: { enum: string[] } }).action.enum).toEqual(['from_file', 'create_upload', 'complete_upload', 'publish_upload', 'publish_existing']);
  });

  it('invokes the three signed-upload actions', async () => {
    const request = vi.fn(async (path: string) => {
      if (path.includes('/complete')) {
        return { success: true, uploadId: '11111111-1111-4111-8111-111111111111', status: 'ready', contentType: 'video/mp4', sizeBytes: 8 };
      }
      if (path.includes('publish-by-id')) return queued('instagram');
      return {
        success: true,
        uploadId: '11111111-1111-4111-8111-111111111111',
        signedUrl: 'https://storage.test/upload?token=t',
        token: 'tok',
        storagePath: 'user-1/direct-uploads/up-1.mp4',
        expiresAt: '2026-11-12T00:15:00.000Z',
        maxBytes: 8,
      };
    });
    const api = {
      ...fakeClient(request),
      listSocialAccounts: async () => ({ authenticated: true, refreshPending: false, accounts: [{ provider: 'instagram', recordId: 'rec-1', igUserId: 'ig-1', username: 'maria', connectedAt: 1700000000000, lastUsed: 1700000000000 }] }),
    } as unknown as PostEngineerClient;
    const server = createPostEngineerMcpServer(api, 'http');
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const created = await client.callTool({ name: 'publish_video', arguments: { action: 'create_upload', contentType: 'video/mp4', sizeBytes: 8 } });
      const completed = await client.callTool({ name: 'publish_video', arguments: { action: 'complete_upload', uploadId: '11111111-1111-4111-8111-111111111111' } });
      const published = await client.callTool({
        name: 'publish_video',
        arguments: { action: 'publish_upload', provider: 'instagram', persona: PERSONA_ID, firstComment: 'First!', uploadId: '11111111-1111-4111-8111-111111111111', accounts: ['ig-1'], caption: 'hi' },
      });
      expect(created.isError).toBeFalsy();
      expect(completed.isError).toBeFalsy();
      expect(published.isError).toBeFalsy();
    } finally {
      await client.close();
    }
  });
});

describe('publishVideoDirect local file read', () => {
  it.skipIf(process.platform === 'win32')('rejects a video path that is not a regular file before any request', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pe-direct-video-'));
    try {
      const path = join(dir, 'zero.mp4');
      symlinkSync('/dev/zero', path);
      const request = vi.fn();
      const client = { request, getHeaders: () => ({}) } as unknown as PostEngineerClient;
      await expect(
        publishVideoDirect(client, { provider: 'bluesky', personaId: PERSONA_ID, firstComment: 'First!', videoPath: path, accountIds: ['acc-1'], caption: 'hi' }),
      ).rejects.toThrow(`Video "${path}" is not a regular file.`);
      expect(request).not.toHaveBeenCalled();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('publish_uploaded_video first comment', () => {
  it('sends the trimmed first comment in the body', async () => {
    const request = vi.fn(async (_path: string, _init?: { body?: string }) => queued('instagram'));
    await publishUploadedVideo(fakeClient(request), {
      provider: 'instagram',
      personaId: PERSONA_ID,
      uploadId: '11111111-1111-4111-8111-111111111111',
      accountIds: ['ig-1'],
      caption: 'hi',
      firstComment: '  Link in bio ',
    });
    expect(JSON.parse(request.mock.calls[0][1]?.body ?? '{}')).toMatchObject({ firstComment: 'Link in bio' });
  });

  it('rejects a first comment over the limit in the shape', () => {
    expect(PublishUploadedVideoSchema.safeParse({ provider: 'instagram', personaId: PERSONA_ID, uploadId: 'u', accountIds: ['a'], caption: 'c', firstComment: 'x'.repeat(1001) }).success).toBe(false);
  });
});
