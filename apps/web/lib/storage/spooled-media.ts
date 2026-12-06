import 'server-only';

import { createWriteStream, openAsBlob } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

export interface MediaFile {
  blob: Blob;
  release(): Promise<void>;
}

export class MediaOverLimitError extends Error {
  constructor(maxBytes: number) {
    super(`media is larger than ${maxBytes} bytes`);
    this.name = 'MediaOverLimitError';
  }
}

function byteCeiling(maxBytes: number): Transform {
  let received = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length;
      if (received > maxBytes) callback(new MediaOverLimitError(maxBytes));
      else callback(null, chunk);
    },
  });
}

export async function spoolToMediaFile(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<MediaFile> {
  const directory = await mkdtemp(join(tmpdir(), 'post-engineer-media-'));
  const release = () => rm(directory, { recursive: true, force: true });
  try {
    const path = join(directory, 'media');
    await pipeline(Readable.fromWeb(body as NodeReadableStream<Uint8Array>), byteCeiling(maxBytes), createWriteStream(path));
    return { blob: await openAsBlob(path), release };
  } catch (error) {
    await release();
    throw error;
  }
}
