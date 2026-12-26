import { afterEach, describe, expect, it, vi } from 'vitest';
import { MediaOverLimitError, readToMediaFile } from '@/lib/storage/media-file';

const MB = 1024 * 1024;

function pattern(length: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length }, (_, index) => (index * 31 + (index >> 8) * 17) % 256);
}

function streamOf(bytes: Uint8Array<ArrayBuffer>, chunkBytes: number, failAt?: number): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (failAt !== undefined && offset >= failAt) {
        controller.error(new Error('storage connection dropped'));
        return;
      }
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + chunkBytes));
      offset += chunkBytes;
    },
  });
}

async function bytesOf(blob: Blob): Promise<Buffer> {
  return Buffer.from(await blob.arrayBuffer());
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('readToMediaFile', () => {
  it.each([0, 1, 65_536, MB - 1, MB, MB + 1, 3 * MB + 777])('keeps every one of %i bytes in order', async (length) => {
    const bytes = pattern(length);
    const { blob } = await readToMediaFile(streamOf(bytes, 65_521), length);
    expect(blob.size).toBe(length);
    expect((await bytesOf(blob)).equals(Buffer.from(bytes))).toBe(true);
  });

  it('serves any range of a file wrapped the way the publisher wraps it', async () => {
    const bytes = pattern(3 * MB + 777);
    const { blob } = await readToMediaFile(streamOf(bytes, 65_521), bytes.byteLength);
    const file = new File([blob], 'clip.mp4', { type: 'video/mp4' });
    const edges = [0, 1, 65_520, 65_521, MB - 1, MB, MB + 1, 2 * MB + 5, bytes.byteLength - 1, bytes.byteLength];
    for (const start of edges) {
      for (const end of edges.filter((edge) => edge >= start)) {
        const range = await bytesOf(file.slice(start, end));
        expect(range.equals(Buffer.from(bytes.subarray(start, end))), `${start}-${end}`).toBe(true);
      }
    }
  });

  it('never holds the whole download as loose chunks next to the finished file', async () => {
    const looseBytes: number[] = [];
    const NativeBlob = Blob;
    vi.stubGlobal('Blob', class extends NativeBlob {
      constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
        looseBytes.push(parts.reduce((sum, part) => sum + (part instanceof Uint8Array ? part.byteLength : 0), 0));
        super(parts, options);
      }
    });
    await readToMediaFile(streamOf(pattern(8 * MB), 65_536), 8 * MB);
    expect(Math.max(...looseBytes)).toBeLessThanOrEqual(MB + 65_536);
  });

  it('rejects a file over the limit and stops the download', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ pull: (controller) => controller.enqueue(new Uint8Array(65_536)), cancel });
    await expect(readToMediaFile(body, 2 * MB)).rejects.toBeInstanceOf(MediaOverLimitError);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('rejects when the download drops midway instead of returning a short file', async () => {
    const body = streamOf(pattern(3 * MB), 65_536, 2 * MB);
    await expect(readToMediaFile(body, 3 * MB)).rejects.toThrow('storage connection dropped');
  });
});
