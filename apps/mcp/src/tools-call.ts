import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { ApiError, getErrorMessage, sanitizeEngineError } from './errors.js';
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
    const suffix =
      error instanceof ApiError
        ? [
            `status=${error.status}`,
            ...(error.code !== null ? [`code=${error.code}`] : []),
            ...(error.field !== null ? [`field=${error.field}`] : []),
            ...(error.retryAfterSeconds !== null ? [`retryAfterSeconds=${error.retryAfterSeconds}`] : []),
          ].join(' ')
        : '';
    return {
      content: [
        {
          type: 'text',
          text: `Error ${errorVerb}: ${sanitizeEngineError(getErrorMessage(error))}${suffix === '' ? '' : ` [${suffix}]`}`,
        },
      ],
      isError: true,
    };
  }
}
