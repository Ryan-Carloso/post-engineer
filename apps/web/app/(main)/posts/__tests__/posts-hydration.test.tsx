import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { render } from '@testing-library/react';
import posthog from 'posthog-js';

vi.mock('posthog-js', () => ({
  default: {
    init: vi.fn(),
    capture: vi.fn(),
    captureException: vi.fn(),
  },
}));

vi.mock('@/lib/video-scripts-client', () => ({
  useDraftScriptsQuery: () => ({ data: { scripts: [], truncated: false }, isLoading: false, isError: false }),
}));
vi.mock('@/lib/api', () => ({
  useSchedulesQuery: vi.fn(),
  usePersonaListQuery: vi.fn(),
  useSessionQuery: vi.fn(),
}));
const { useSocialAccountsQueryMock, useSocialAccountsQueryWhenEnabledMock } = vi.hoisted(() => ({
  useSocialAccountsQueryMock: vi.fn(),
  useSocialAccountsQueryWhenEnabledMock: vi.fn(),
}));

vi.mock('@/lib/social-accounts-queries', () => ({
  useSocialAccountsQuery: useSocialAccountsQueryMock,
  useSocialAccountsQueryWhenEnabled: useSocialAccountsQueryWhenEnabledMock,
}));
vi.mock('@/lib/access-query', () => ({
  useAccessQuery: vi.fn(),
}));
vi.mock('@/lib/schedule-range', () => ({
  RANGE_MAX_SLOTS: 1000,
  scheduleRangeQueryOptions: vi.fn(() => ({ queryKey: ['schedule-range'], queryFn: vi.fn() })),
  useScheduleRangeQuery: vi.fn(),
  useHasAnyPostQuery: vi.fn(),
}));
vi.mock('@/lib/pipeline-client', () => ({
  usePipelinePostsQuery: vi.fn(),
  usePipelineMoveMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false, isError: false })),
}));
vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: vi.fn(() => ({ auth: { getSession: vi.fn(() => Promise.resolve({ data: { session: null } })) } })),
}));
vi.mock('@/lib/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ComponentProps<'img'>) => <img alt={alt} {...props} />,
}));
vi.mock('next/navigation', () => ({
  useRouter: vi.fn(() => ({ push: vi.fn(), replace: vi.fn() })),
  usePathname: vi.fn(() => '/posts'),
  useSearchParams: () => new URLSearchParams(''),
}));

import Providers from '@/app/providers';
import { AppShell } from '@/components/ui/app-shell';
import PostsPage from '@/app/(main)/posts/page';
import { useSchedulesQuery, usePersonaListQuery, useSessionQuery } from '@/lib/api';
import { useSocialAccountsQueryWhenEnabled } from '@/lib/social-accounts-queries';
import { useAccessQuery } from '@/lib/access-query';
import { useScheduleRangeQuery, useHasAnyPostQuery } from '@/lib/schedule-range';
import { usePipelinePostsQuery } from '@/lib/pipeline-client';

function loadingMocks(): void {
  vi.mocked(usePipelinePostsQuery).mockReturnValue({ data: undefined, isPending: true, isLoading: true, isError: false, refetch: vi.fn() } as never);
  vi.mocked(usePersonaListQuery).mockReturnValue({ data: undefined, isLoading: true, isError: false, refetch: vi.fn() } as never);
  vi.mocked(useSchedulesQuery).mockReturnValue({ data: undefined, isLoading: true, isError: false, refetch: vi.fn() } as never);
  vi.mocked(useSessionQuery).mockReturnValue({ data: undefined, isLoading: true, isError: false, refetch: vi.fn() } as never);
  vi.mocked(useSocialAccountsQueryWhenEnabled).mockReturnValue({ data: undefined, isLoading: true, isError: false, refetch: vi.fn() } as never);
  vi.mocked(useAccessQuery).mockReturnValue({ data: undefined, isLoading: true, isError: false } as never);
  vi.mocked(useScheduleRangeQuery).mockReturnValue({ data: undefined, isLoading: true, isFetching: false, isError: false, refetch: vi.fn() } as never);
  vi.mocked(useHasAnyPostQuery).mockReturnValue({ data: undefined, isLoading: true, refetch: vi.fn() } as never);
}

async function hydrateAndCollect(): Promise<string[]> {
  const errors: string[] = [];
  const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errors.push(args.map((arg) => String(arg)).join(' '));
  });
  const tree = (
    <Providers>
      <AppShell>
        <PostsPage />
      </AppShell>
    </Providers>
  );
  const html = renderToString(tree);
  const container = document.createElement('div');
  document.body.appendChild(container);
  container.innerHTML = html;
  const root = hydrateRoot(container, tree);
  await new Promise((resolve) => setTimeout(resolve, 100));
  root.unmount();
  container.remove();
  spy.mockRestore();
  return errors;
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('posts hydration probe', () => {
  it('does not initialize PostHog on import', async () => {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test_key');
    vi.resetModules();
    const freshPosthog = (await import('posthog-js')).default;
    await import('@/lib/posthog-client');
    expect(vi.mocked(freshPosthog.init)).not.toHaveBeenCalled();
  });

  it('initializes PostHog only after hydration, never during server render', async () => {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test_key');
    loadingMocks();
    const tree = (
      <Providers>
        <AppShell>
          <PostsPage />
        </AppShell>
      </Providers>
    );
    renderToString(tree);
    expect(vi.mocked(posthog.init)).not.toHaveBeenCalled();
    const { unmount } = render(tree);
    expect(vi.mocked(posthog.init)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(posthog.init).mock.calls[0]?.[0]).toBe('phc_test_key');
    expect(vi.mocked(posthog.init).mock.calls[0]?.[1]).toMatchObject({ capture_exceptions: true });
    unmount();
  });

  it('hydrates the loading shell without a mismatch', async () => {
    loadingMocks();
    const errors = await hydrateAndCollect();
    expect(errors.join('\n')).not.toContain('Hydration');
  });

  it('hydrates the loaded pipeline board without a mismatch', async () => {
    loadingMocks();
    const post = {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Roteiro da manhã',
      pipelineStatus: 'script_awaiting_approval',
      pipelineError: null,
      script: 'Acorda e grava.',
      rejectedReason: null,
      slotAt: new Date().toISOString(),
      status: 'pending',
      personaId: 'persona-e2e-1',
      personaName: 'E2E Persona',
      providers: ['youtube'],
      createdByKeyId: 'key-1',
      createdByKeyName: 'Agente',
      mediaKind: null,
      mediaRef: null,
    };
    vi.mocked(usePipelinePostsQuery).mockReturnValue({ data: { posts: [post], truncated: false }, isPending: false, isLoading: false, isError: false, refetch: vi.fn() } as never);
    vi.mocked(usePersonaListQuery).mockReturnValue({ data: [{ id: 'persona-e2e-1', name: 'E2E Persona' }], isLoading: false, isError: false, refetch: vi.fn() } as never);
    const errors = await hydrateAndCollect();
    expect(errors.join('\n')).not.toContain('Hydration');
  });

  it('hydrates without a mismatch when pipeline data lands during hydration', async () => {
    loadingMocks();
    const errors: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map((arg) => String(arg)).join(' '));
    });
    try {
      const tree = (
        <Providers>
          <AppShell>
            <PostsPage />
          </AppShell>
        </Providers>
      );
      const html = renderToString(tree);
      const container = document.createElement('div');
      document.body.appendChild(container);
      container.innerHTML = html;
      const post = {
        id: '11111111-1111-4111-8111-111111111111',
        title: 'Roteiro da manhã',
        pipelineStatus: 'script_awaiting_approval',
        pipelineError: null,
        script: 'Acorda e grava.',
        rejectedReason: null,
        slotAt: new Date().toISOString(),
        status: 'pending',
        personaId: 'persona-e2e-1',
        personaName: 'E2E Persona',
        providers: ['youtube'],
        createdByKeyId: 'key-1',
        createdByKeyName: 'Agente',
        mediaKind: null,
        mediaRef: null,
      };
      vi.mocked(usePipelinePostsQuery).mockReturnValue({ data: { posts: [post], truncated: false }, isPending: false, isLoading: false, isError: false, refetch: vi.fn() } as never);
      vi.mocked(usePersonaListQuery).mockReturnValue({ data: [{ id: 'persona-e2e-1', name: 'E2E Persona' }], isLoading: false, isError: false, refetch: vi.fn() } as never);
      const root = hydrateRoot(container, tree);
      await new Promise((resolve) => setTimeout(resolve, 100));
      root.unmount();
      container.remove();
    } finally {
      spy.mockRestore();
    }
    expect(errors.join('\n')).not.toContain('Hydration');
  });
});
