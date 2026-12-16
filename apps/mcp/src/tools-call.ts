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

function apiErrorSuffix(error: unknown): string {
  if (!(error instanceof ApiError)) return '';
  const parts = [`status=${error.status}`];
  if (error.code !== null) parts.push(`code=${error.code}`);
  if (error.field !== null) parts.push(`field=${error.field}`);
  if (error.retryAfterSeconds !== null) parts.push(`retryAfterSeconds=${error.retryAfterSeconds}`);
  return ` [${parts.join(' ')}]`;
}

export async function handleLibraryCall<Result>(
  tool: string,
  action: string,
  clientCall: () => Promise<Result>,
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
          text: `Error in ${tool} · ${action}: ${sanitizeEngineError(getErrorMessage(error))}${apiErrorSuffix(error)}`,
        },
      ],
      isError: true,
    };
  }
}
