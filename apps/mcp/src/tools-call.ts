import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { getErrorMessage } from './errors.js';
import { buildImageBlocks, type ImageSource } from './image-content.js';

export type McpToolResponse = CallToolResult;

export function jsonText(value: unknown): string {
  return JSON.stringify(value);
}

export interface LibraryImageOptions {
  baseUrl?: string;
  maxImages?: number;
}

export async function handleLibraryCall<Result>(
  clientCall: () => Promise<Result>,
  errorVerb: string,
  successPrefix?: string | ((result: Result) => string),
  images?: (result: Result) => readonly ImageSource[],
  imageOptions?: LibraryImageOptions,
): Promise<McpToolResponse> {
  try {
    const result = await clientCall();
    const prefix = typeof successPrefix === 'function' ? successPrefix(result) : successPrefix;
    const text = prefix ? `${prefix}: ${jsonText(result)}` : jsonText(result);
    const content: CallToolResult['content'] = [{ type: 'text', text }];
    if (images !== undefined) {
      const blocks = await Promise.resolve(result)
        .then((value) => buildImageBlocks(images(value), imageOptions))
        .catch(() => []);
      content.push(...blocks);
    }
    return { content };
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `Error ${errorVerb}: ${getErrorMessage(error)}`,
        },
      ],
      isError: true,
    };
  }
}
