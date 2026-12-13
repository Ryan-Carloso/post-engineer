import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { getErrorMessage } from './errors.js';

export type McpToolResponse = CallToolResult;

/** Tool answers are compact JSON: indentation only costs the reader tokens. */
export function jsonText(value: unknown): string {
  return JSON.stringify(value);
}

export async function handleLibraryCall<Result>(
  clientCall: () => Promise<Result>,
  errorVerb: string,
  successPrefix?: string | ((result: Result) => string),
): Promise<McpToolResponse> {
  try {
    const result = await clientCall();
    const prefix = typeof successPrefix === 'function' ? successPrefix(result) : successPrefix;
    const text = prefix ? `${prefix}: ${jsonText(result)}` : jsonText(result);
    return {
      content: [{ type: 'text', text }],
    };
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
