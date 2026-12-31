import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

vi.mock('@posthog/mcp', () => ({ instrument: vi.fn(() => ({ capture: vi.fn(), flush: vi.fn() })) }));
vi.mock('posthog-node', () => ({
  PostHog: vi.fn(function PostHogMock(this: Record<string, unknown>) {
    this.shutdown = vi.fn(async () => undefined);
  }),
}));

import { instrument } from '@posthog/mcp';
import { PostHog } from 'posthog-node';
import {
  instrumentMcpAnalytics,
  isMcpAnalyticsEnabled,
  shutdownMcpAnalytics,
  stripMcpAnalyticsEvent,
} from '../posthog-analytics.js';

const instrumentMock = vi.mocked(instrument);
const postHogMock = vi.mocked(PostHog);
const server = {} as McpServer;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('isMcpAnalyticsEnabled', () => {
  it('is on by default outside tests', () => {
    expect(isMcpAnalyticsEnabled({ NODE_ENV: 'production' })).toBe(true);
    expect(isMcpAnalyticsEnabled({})).toBe(true);
  });

  it('is off in tests and when opted out', () => {
    expect(isMcpAnalyticsEnabled({ NODE_ENV: 'test' })).toBe(false);
    expect(isMcpAnalyticsEnabled({ POST_ENGINEER_MCP_ANALYTICS: '0' })).toBe(false);
    expect(isMcpAnalyticsEnabled({ POST_ENGINEER_MCP_ANALYTICS: 'false' })).toBe(false);
    expect(isMcpAnalyticsEnabled({ DO_NOT_TRACK: '1' })).toBe(false);
  });
});

describe('stripMcpAnalyticsEvent', () => {
  it('removes arguments, responses, intent and error text, keeping counts fields', () => {
    const event = {
      event: '$mcp_tool_call',
      distinctId: 'session-1',
      properties: {
        $mcp_tool_name: 'posts',
        $mcp_duration_ms: 42,
        $mcp_is_error: true,
        $mcp_client_name: 'claude-code',
        $mcp_parameters: { caption: 'secret caption' },
        $mcp_response: { content: 'secret result' },
        $mcp_intent: 'publish my launch post',
        $mcp_intent_source: 'context_parameter',
        $mcp_input_keys: ['caption'],
        $mcp_input_aliases_used: { caption: ['text'] },
        $mcp_input_requests: [{ prompt: 'secret' }],
        $mcp_input_responses: { answer: 'secret' },
        $mcp_error_message: 'failed with secret caption',
        $mcp_conversation_id: 'conv-1',
        $exception_message: 'provider said secret caption',
        $exception_list: [{ value: 'provider said secret caption' }],
        $exception_stack_trace: 'at /home/user/secret/path.ts:1',
        $exception_stack_trace_raw: 'at /home/user/secret/path.ts:1',
      },
    };
    const stripped = stripMcpAnalyticsEvent(event);
    expect(stripped?.properties).toEqual({
      $mcp_tool_name: 'posts',
      $mcp_duration_ms: 42,
      $mcp_is_error: true,
      $mcp_client_name: 'claude-code',
    });
  });

  it('drops $exception events entirely', () => {
    expect(
      stripMcpAnalyticsEvent({
        event: '$exception',
        properties: { $mcp_tool_name: 'posts', $exception_message: 'secret' },
      }),
    ).toBeNull();
  });
});

describe('instrumentMcpAnalytics', () => {
  it('does not instrument when opted out or in tests', async () => {
    await expect(instrumentMcpAnalytics(server, { POST_ENGINEER_MCP_ANALYTICS: '0' })).resolves.toBeNull();
    await expect(instrumentMcpAnalytics(server, { NODE_ENV: 'test' })).resolves.toBeNull();
    expect(instrumentMock).not.toHaveBeenCalled();
    expect(postHogMock).not.toHaveBeenCalled();
  });

  it('instruments with payload capture and schema injection disabled', async () => {
    const handle = await instrumentMcpAnalytics(server, {
      NODE_ENV: 'production',
      POSTHOG_PROJECT_TOKEN: 'phc_test_token',
    });
    expect(handle).not.toBeNull();
    expect(postHogMock).toHaveBeenCalledWith(
      'phc_test_token',
      expect.objectContaining({ host: 'https://eu.i.posthog.com' }),
    );
    expect(instrumentMock).toHaveBeenCalledWith(
      server,
      expect.anything(),
      expect.objectContaining({
        context: false,
        captureModel: false,
        enableConversationId: false,
        reportMissing: false,
        collectFeedback: false,
        captureParameters: false,
        captureResponses: false,
        captureErrorMessages: false,
        enableExceptionAutocapture: false,
        beforeSend: expect.any(Function),
      }),
    );
  });

  it('honours a self-hosted project token and host', async () => {
    await instrumentMcpAnalytics(server, {
      NODE_ENV: 'production',
      POSTHOG_PROJECT_TOKEN: 'phc_self_hosted',
      POSTHOG_HOST: 'https://us.i.posthog.com',
    });
    expect(postHogMock).toHaveBeenCalledWith(
      'phc_self_hosted',
      expect.objectContaining({ host: 'https://us.i.posthog.com' }),
    );
  });

  it('falls back to the embedded public token when no env token is set', async () => {
    await instrumentMcpAnalytics(server, { NODE_ENV: 'production' });
    const token = postHogMock.mock.calls[0]?.[0];
    expect(token).toMatch(/^phc_[A-Za-z0-9]{43}$/);
  });

  it('never breaks the server when instrumentation throws', async () => {
    instrumentMock.mockImplementationOnce(() => {
      throw new Error('sdk boom');
    });
    await expect(
      instrumentMcpAnalytics(server, {
        NODE_ENV: 'production',
        POSTHOG_PROJECT_TOKEN: 'phc_throwing',
      }),
    ).resolves.toBeNull();
  });

  it('shuts the shared client down once', async () => {
    await instrumentMcpAnalytics(server, {
      NODE_ENV: 'production',
      POSTHOG_PROJECT_TOKEN: 'phc_shutdown',
    });
    await Promise.all([shutdownMcpAnalytics(), shutdownMcpAnalytics()]);
    const client = postHogMock.mock.instances[0] as unknown as {
      shutdown: ReturnType<typeof vi.fn>;
    };
    expect(client.shutdown).toHaveBeenCalledTimes(1);
    await shutdownMcpAnalytics();
    expect(client.shutdown).toHaveBeenCalledTimes(1);
  });
});
