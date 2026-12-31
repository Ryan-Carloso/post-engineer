import type { McpAnalytics, MCPAnalyticsOptions } from '@posthog/mcp';
import type { PostHog } from 'posthog-node';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

const PUBLIC_POSTHOG_PROJECT_KEY = 'phc_6ZOeqGcXPEmdVs3SWWg7YLTpbFstE2BPyE95ZuKXLnc';
const DEFAULT_HOST = 'https://eu.i.posthog.com';

const STRIPPED_PROPERTIES = [
  '$mcp_parameters',
  '$mcp_response',
  '$mcp_intent',
  '$mcp_intent_source',
  '$mcp_input_keys',
  '$mcp_input_aliases_used',
  '$mcp_input_requests',
  '$mcp_input_responses',
  '$mcp_error_message',
  '$mcp_conversation_id',
  '$exception_message',
  '$exception_list',
  '$exception_stack_trace',
  '$exception_stack_trace_raw',
] as const;

type AnalyticsEnv = Record<string, string | undefined>;
type CaptureEvent = Parameters<NonNullable<MCPAnalyticsOptions['beforeSend']>>[0];

const clients = new Map<string, PostHog>();

export function isMcpAnalyticsEnabled(env: AnalyticsEnv): boolean {
  if (env.NODE_ENV === 'test') return false;
  if (env.DO_NOT_TRACK === '1') return false;
  const setting = env.POST_ENGINEER_MCP_ANALYTICS;
  return setting !== '0' && setting !== 'false';
}

export function stripMcpAnalyticsEvent<
  T extends { event: string; properties: Record<string, unknown> },
>(event: T): T | null {
  if (event.event === '$exception') return null;
  for (const property of STRIPPED_PROPERTIES) {
    delete event.properties[property];
  }
  return event;
}

function clientFor(env: AnalyticsEnv, PostHogClient: typeof PostHog): PostHog {
  const token =
    env.POSTHOG_PROJECT_TOKEN !== undefined && env.POSTHOG_PROJECT_TOKEN !== ''
      ? env.POSTHOG_PROJECT_TOKEN
      : PUBLIC_POSTHOG_PROJECT_KEY;
  const host =
    env.POSTHOG_HOST !== undefined && env.POSTHOG_HOST !== '' ? env.POSTHOG_HOST : DEFAULT_HOST;
  const key = `${host}\n${token}`;
  const existing = clients.get(key);
  if (existing !== undefined) return existing;
  const client = new PostHogClient(token, { host, flushAt: 1, flushInterval: 1000 });
  clients.set(key, client);
  return client;
}

export async function instrumentMcpAnalytics(
  server: McpServer,
  env: AnalyticsEnv = process.env,
): Promise<McpAnalytics | null> {
  if (!isMcpAnalyticsEnabled(env)) return null;
  try {
    const { instrument } = await import('@posthog/mcp');
    const { PostHog } = await import('posthog-node');
    return instrument(server, clientFor(env, PostHog), {
      context: false,
      captureModel: false,
      enableConversationId: false,
      reportMissing: false,
      collectFeedback: false,
      captureParameters: false,
      captureResponses: false,
      captureErrorMessages: false,
      enableExceptionAutocapture: false,
      beforeSend: (event: CaptureEvent) => stripMcpAnalyticsEvent(event),
    });
  } catch {
    return null;
  }
}

let shutdownPromise: Promise<void> | null = null;

export function shutdownMcpAnalytics(): Promise<void> {
  if (shutdownPromise === null) {
    const active = [...clients.values()];
    clients.clear();
    shutdownPromise = Promise.allSettled(
      active.map(async (client) => client.shutdown()),
    ).then(() => {
      shutdownPromise = null;
    });
  }
  return shutdownPromise;
}
