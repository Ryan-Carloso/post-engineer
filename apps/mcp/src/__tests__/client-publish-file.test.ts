import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../signed-upload.js', () => ({ uploadBytes: vi.fn() }));
vi.mock('../client-publish-uploaded.js', () => ({ publishUploadedVideo: vi.fn() }));

import type { PostEngineerClient } from '../client.js';
import type { PublishVideoDirectInput } from '../client-types.js';
import { publishVideoDirect } from '../client-publish-file.js';
import { publishUploadedVideo } from '../client-publish-uploaded.js';
import { uploadBytes } from '../signed-upload.js';

const DIRECTORY = mkdtempSync(join(tmpdir(), 'mcp-publish-file-'));
const PERSONA = '11111111-2222-4333-8444-555555555555';
const QUEUED = { success: true, slot: { id: 'slot-1', status: 'ready', slotAt: '2026-12-11T10:00:00.000Z' } };

afterAll(() => rmSync(DIRECTORY, { recursive: true, force: true }));

const client = {} as PostEngineerClient;
const uploadBytesMock = vi.mocked(uploadBytes);
const publishUploadedVideoMock = vi.mocked(publishUploadedVideo);

function video(name: string, bytes: Uint8Array): string {
  const path = join(DIRECTORY, name);
  writeFileSync(path, bytes);
  return path;
}

let counter = 0;

function input(overrides: Partial<PublishVideoDirectInput> = {}): PublishVideoDirectInput {
  counter += 1;
  return {
    personaId: PERSONA,
    provider: 'youtube',
    videoPath: video(`clip-${counter}.mp4`, new Uint8Array([1, 2, 3])),
    accountIds: ['UC1'],
    title: 'T',
    description: 'D',
    tags: ['tag'],
    privacyStatus: 'public',
    firstComment: 'First!',
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  uploadBytesMock.mockResolvedValue('upload-1');
  publishUploadedVideoMock.mockResolvedValue(QUEUED as never);
});

describe('publishVideoDirect', () => {
  it('uploads the bytes as video/mp4 and queues the publish with that upload id', async () => {
    const result = await publishVideoDirect(client, input());

    expect(uploadBytesMock).toHaveBeenCalledWith(client, 'media', 'video/mp4', new Uint8Array([1, 2, 3]));
    expect(publishUploadedVideoMock).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        personaId: PERSONA,
        provider: 'youtube',
        uploadId: 'upload-1',
        accountIds: ['UC1'],
        title: 'T',
        description: 'D',
        tags: ['tag'],
        privacyStatus: 'public',
        firstComment: 'First!',
      }),
    );
    expect(result).toBe(QUEUED);
  });

  it('sends a .mov as video/quicktime', async () => {
    await publishVideoDirect(client, input({ videoPath: video('clip.mov', new Uint8Array([9])) }));

    expect(uploadBytesMock).toHaveBeenCalledWith(client, 'media', 'video/quicktime', new Uint8Array([9]));
  });

  it('refuses an extension the networks cannot take, before uploading anything', async () => {
    await expect(publishVideoDirect(client, input({ videoPath: video('clip.avi', new Uint8Array([1])) }))).rejects.toThrow(
      /Unsupported video extension "\.avi"/,
    );
    expect(uploadBytesMock).not.toHaveBeenCalled();
  });

  it('refuses an empty account list', async () => {
    await expect(publishVideoDirect(client, input({ accountIds: [] }))).rejects.toThrow(/At least one account ID is required/);
    expect(uploadBytesMock).not.toHaveBeenCalled();
  });

  it('refuses an empty file instead of uploading zero bytes', async () => {
    await expect(publishVideoDirect(client, input({ videoPath: video('empty.mp4', new Uint8Array()) }))).rejects.toThrow(/is empty/);
    expect(uploadBytesMock).not.toHaveBeenCalled();
  });

  it('refuses a path that is not a regular file', async () => {
    const directory = join(DIRECTORY, 'folder.mp4');
    mkdirSync(directory);
    await expect(publishVideoDirect(client, input({ videoPath: directory }))).rejects.toThrow(/is not a regular file/);
    expect(uploadBytesMock).not.toHaveBeenCalled();
  });
});
