import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { loadImage } from './remote-image.js';

export interface ImageSource {
  label: string;
  url: string;
}

export interface ImageBlockOptions {
  baseUrl?: string;
  maxImages?: number;
}

type ContentBlock = CallToolResult['content'][number];

export async function buildImageBlocks(
  sources: readonly ImageSource[],
  options: ImageBlockOptions = {},
): Promise<ContentBlock[]> {
  const limit = options.maxImages ?? 20;
  if (limit <= 0) return [];
  const unique: ImageSource[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    if (source.url.trim() === '' || seen.has(source.url)) continue;
    seen.add(source.url);
    unique.push(source);
    if (unique.length >= limit) break;
  }
  const loaded = await Promise.all(
    unique.map(async (source) => ({
      source,
      image: await loadImage(source.url, { baseUrl: options.baseUrl }).catch(() => null),
    })),
  );
  const blocks: ContentBlock[] = [];
  for (const { source, image } of loaded) {
    if (image === null) continue;
    blocks.push({ type: 'text', text: source.label.trim() === '' ? 'Image:' : source.label });
    blocks.push({ type: 'image', data: image.data, mimeType: image.mimeType });
  }
  return blocks;
}
