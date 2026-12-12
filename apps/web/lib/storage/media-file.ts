import 'server-only';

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

export async function readToMediaFile(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<MediaFile> {
  const reader = body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      throw new MediaOverLimitError(maxBytes);
    }
    chunks.push(value as Uint8Array<ArrayBuffer>);
  }
  return { blob: new Blob(chunks), release: async () => undefined };
}
