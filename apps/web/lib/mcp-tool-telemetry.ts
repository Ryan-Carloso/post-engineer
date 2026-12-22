import { getPostHogServer } from './posthog-server';
import { redactCredentialFragments } from './scrub';

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const CALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,20})?$/;

export type McpAuthMethod = 'api_key' | 'oauth';

interface McpToolCaller {
  userId: string;
  authMethod: McpAuthMethod;
}

const callers = new WeakMap<Request, McpToolCaller>();
const recorded = new WeakSet<Request>();

const CALL_REQUEST = /^[1-9]\d{0,5}$/;

const STATIC_SEGMENT = /^[a-z][a-z0-9-]{0,40}$/;

function telemetryPath(url: string): string {
  const segments = new URL(url).pathname.split('/').map((segment) => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return ':param';
    }
    return decoded === '' || (STATIC_SEGMENT.test(decoded) && !CALL_ID.test(decoded)) ? decoded : ':param';
  });
  const path = redactCredentialFragments(segments.join('/'));
  const parts = path.split('/');
  if (parts.length === 4 && parts[1] === 'api' && parts[2] === 'prompts' && STATIC_SEGMENT.test(parts[3] ?? '')) {
    parts[3] = ':param';
  }
  return parts.join('/');
}

function headerMatching(request: Request, name: string, pattern: RegExp): string | undefined {
  const value = request.headers.get(name);
  return value !== null && pattern.test(value) ? value : undefined;
}

export function noteMcpToolCaller(request: Request, userId: string, authMethod: McpAuthMethod): void {
  try {
    if (recorded.has(request) || callers.has(request)) return;
    callers.set(request, { userId, authMethod });
  } catch {
  }
}

export function recordMcpToolCall(request: Request | undefined, status: number): void {
  try {
    if (request === undefined || recorded.has(request)) return;
    const caller = callers.get(request);
    if (caller === undefined) return;
    const tool = headerMatching(request, 'x-mcp-tool', TOOL_NAME);
    if (tool === undefined) return;
    recorded.add(request);
    const ok = status >= 200 && status < 300;
    const callRequest = headerMatching(request, 'x-mcp-call-request', CALL_REQUEST);
    const followUp = callRequest !== undefined && callRequest !== '1';
    if (followUp && ok) return;
    const client = getPostHogServer();
    if (client === null) return;
    const properties: Record<string, unknown> = {
      tool,
      auth_method: caller.authMethod,
      method: request.method,
      path: telemetryPath(request.url),
      status,
      ok,
    };
    const action = headerMatching(request, 'x-mcp-action', TOOL_NAME);
    if (action !== undefined) properties.action = action;
    const callId = headerMatching(request, 'x-mcp-call-id', CALL_ID);
    if (callId !== undefined) properties.call_id = callId;
    const version = headerMatching(request, 'x-mcp-version', VERSION);
    if (version !== undefined) properties.mcp_version = version;
    if (followUp) {
      properties.call_request = Number(callRequest);
      client.captureAs(caller.userId, 'mcp_tool_request_failed', properties);
      return;
    }
    client.captureAs(caller.userId, 'mcp_tool_called', properties);
  } catch {
  }
}
