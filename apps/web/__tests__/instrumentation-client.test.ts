import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

interface SessionSnapshot {
  user?: { id?: string };
}

type AuthListener = (event: string, session: SessionSnapshot | null) => void;

const harness = vi.hoisted(() => ({
  initArgs: [] as unknown[][],
  identify: vi.fn(),
  reset: vi.fn(),
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
}));

const { initArgs, identify, reset, getSession, onAuthStateChange } = harness;

vi.mock('posthog-js', () => ({
  default: {
    init: (...args: unknown[]) => {
      harness.initArgs.push(args);
    },
    identify: (...args: unknown[]) => harness.identify(...args),
    reset: (...args: unknown[]) => harness.reset(...args),
  },
}));

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({
    auth: {
      getSession: (...args: unknown[]) => harness.getSession(...args),
      onAuthStateChange: (...args: unknown[]) => harness.onAuthStateChange(...args),
    },
  }),
}));

import { DEFAULT_POSTHOG_HOST } from '@/lib/posthog-config';

const misconfiguredHost = 'phc_notARealProjectKey0000000000000000000000000';

async function loadClient(host: string | undefined): Promise<void> {
  vi.resetModules();
  initArgs.length = 0;
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test_key');
  if (host === undefined) {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', undefined);
  } else {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', host);
  }
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await import('@/instrumentation-client');
}

function lastApiHost(): unknown {
  const options = initArgs[0]?.[1] as { api_host?: unknown };
  return options?.api_host;
}

function sessionResult(userId: string): { data: { session: SessionSnapshot }; error: null } {
  return { data: { session: { user: { id: userId } } }, error: null };
}

function installListener(): { current: AuthListener | undefined } {
  const box: { current: AuthListener | undefined } = { current: undefined };
  onAuthStateChange.mockImplementation((callback: AuthListener) => {
    box.current = callback;
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  return box;
}

describe('instrumentation-client PostHog host', () => {
  beforeEach(() => {
    initArgs.length = 0;
    identify.mockReset();
    reset.mockReset();
    getSession.mockReset();
    onAuthStateChange.mockReset();
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('passes the default ingest host when no host is configured', async () => {
    await loadClient(undefined);
    expect(lastApiHost()).toBe(DEFAULT_POSTHOG_HOST);
  });

  it('passes the default ingest host for the documented empty value', async () => {
    await loadClient('');
    expect(lastApiHost()).toBe(DEFAULT_POSTHOG_HOST);
  });

  it('rejects a project API key used as the host', async () => {
    await loadClient(misconfiguredHost);
    expect(lastApiHost()).toBe(DEFAULT_POSTHOG_HOST);
  });

  it('never logs the rejected host value', async () => {
    await loadClient(misconfiguredHost);
    const warnings = vi
      .mocked(console.warn)
      .mock.calls.map((call) => call.map(String).join(' '))
      .join('\n');
    expect(warnings).toContain('NEXT_PUBLIC_POSTHOG_HOST');
    expect(warnings).not.toContain(misconfiguredHost);
  });

  it.each([
    ['a bare host without scheme', 'eu.i.posthog.com'],
    ['a non-http scheme', 'javascript:alert(1)'],
  ])('rejects %s', async (_label, host) => {
    await loadClient(host);
    expect(lastApiHost()).toBe(DEFAULT_POSTHOG_HOST);
  });

  it('honors a valid custom self-hosted URL', async () => {
    await loadClient('https://posthog.internal.example:8000');
    expect(lastApiHost()).toBe('https://posthog.internal.example:8000');
  });

  it('rejects a remote http host', async () => {
    await loadClient('http://posthog.internal.example:8000');
    expect(lastApiHost()).toBe(DEFAULT_POSTHOG_HOST);
  });

  it('still allows a loopback http host', async () => {
    await loadClient('http://localhost:8000');
    expect(lastApiHost()).toBe('http://localhost:8000');
  });
});

describe('instrumentation-client identify', () => {
  beforeEach(() => {
    initArgs.length = 0;
    identify.mockReset();
    reset.mockReset();
    getSession.mockReset();
    onAuthStateChange.mockReset();
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('identifies the authenticated user once', async () => {
    getSession.mockResolvedValue(sessionResult('user-1'));
    const listener = installListener();
    await loadClient('https://eu.i.posthog.com');
    await vi.waitFor(() => expect(identify).toHaveBeenCalledTimes(1));
    expect(identify).toHaveBeenCalledWith('user-1');
    listener.current?.('INITIAL_SESSION', { user: { id: 'user-1' } });
    listener.current?.('TOKEN_REFRESHED', { user: { id: 'user-1' } });
    listener.current?.('SIGNED_IN', { user: { id: 'user-1' } });
    expect(identify).toHaveBeenCalledTimes(1);
  });

  it('identifies again after logout when a new session starts', async () => {
    getSession.mockResolvedValue(sessionResult('user-1'));
    const listener = installListener();
    await loadClient('https://eu.i.posthog.com');
    await vi.waitFor(() => expect(identify).toHaveBeenCalledTimes(1));
    listener.current?.('SIGNED_OUT', null);
    expect(reset).toHaveBeenCalledTimes(1);
    listener.current?.('SIGNED_OUT', null);
    expect(reset).toHaveBeenCalledTimes(1);
    listener.current?.('SIGNED_IN', { user: { id: 'user-2' } });
    expect(identify).toHaveBeenCalledTimes(2);
    expect(identify).toHaveBeenLastCalledWith('user-2');
  });

  it('does not reset PostHog for a visitor who never signed in', async () => {
    const listener = installListener();
    await loadClient('https://eu.i.posthog.com');
    await vi.waitFor(() => expect(getSession).toHaveBeenCalled());
    listener.current?.('INITIAL_SESSION', null);
    expect(reset).not.toHaveBeenCalled();
    expect(identify).not.toHaveBeenCalled();
  });

  it('identifies when the session appears after the page loads logged out', async () => {
    const listener = installListener();
    await loadClient('https://eu.i.posthog.com');
    await vi.waitFor(() => expect(getSession).toHaveBeenCalled());
    expect(identify).not.toHaveBeenCalled();
    listener.current?.('SIGNED_IN', { user: { id: 'user-9' } });
    expect(identify).toHaveBeenCalledTimes(1);
    expect(identify).toHaveBeenCalledWith('user-9');
  });

  it('does not identify an empty user id', async () => {
    getSession.mockResolvedValue({ data: { session: { user: { id: '' } } }, error: null });
    await loadClient('https://eu.i.posthog.com');
    await vi.waitFor(() => expect(getSession).toHaveBeenCalled());
    expect(identify).not.toHaveBeenCalled();
  });

  it('does not read the session when PostHog is disabled', async () => {
    vi.resetModules();
    initArgs.length = 0;
    identify.mockClear();
    reset.mockClear();
    getSession.mockClear();
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await import('@/instrumentation-client');
    expect(initArgs).toEqual([]);
    expect(getSession).not.toHaveBeenCalled();
    expect(identify).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
  });
});
