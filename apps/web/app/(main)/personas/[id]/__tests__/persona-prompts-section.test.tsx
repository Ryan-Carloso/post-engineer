import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { enDictionary } from '@/lib/i18n';
import { defaultPersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';
import PersonaPromptsSection from '../persona-prompts-section';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string, vars?: Record<string, string | number>) => {
      const [section, name] = key.split('.');
      const template = (enDictionary as unknown as Record<string, Record<string, string>>)[section]?.[name] ?? key;
      return template.replace(/\{(\w+)\}/g, (_match, variable: string) => String(vars?.[variable] ?? ''));
    },
  }),
}));

const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PERSONA_ID = '22222222-2222-4222-8222-222222222222';

const VIDEO_PROMPT = {
  slug: 'video-prompt',
  title: 'Video prompt',
  source: 'own',
  visibility: 'private',
  verified: false,
  kind: 'video',
} as const;

const IMAGE_PROMPT = {
  slug: 'image-prompt',
  title: 'Image prompt',
  source: 'own',
  visibility: 'private',
  verified: false,
  kind: 'image',
} as const;

const SCRIPT_PROMPT = {
  slug: 'script-prompt',
  title: 'Script prompt',
  source: 'own',
  visibility: 'private',
  verified: false,
  kind: 'script',
} as const;

const COMMUNITY_PROMPT = {
  slug: 'community-prompt',
  title: 'Community prompt',
  source: 'community',
  visibility: 'public',
  verified: false,
  kind: 'video',
} as const;

function pipelineBody() {
  const graph = defaultPersonaPipelineGraph();
  return {
    success: true,
    pipeline: 'default',
    name: 'Default pipeline',
    isDefault: true,
    version: 1,
    nodes: graph.nodes,
    edges: graph.edges,
    counts: {},
    queue: { ready: 0, claimed: 0, oldestReadyAt: null },
  };
}

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PersonaPromptsSection personaId={PERSONA_ID} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonaPromptsSection', () => {
  it('lists linked prompts with pipeline suggestions and other own prompts, hiding community prompts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const path = String(input);
        if (path.startsWith('/api/prompts?source=own&personaId=')) {
          return Response.json({ success: true, prompts: [VIDEO_PROMPT, IMAGE_PROMPT] });
        }
        if (path === '/api/prompts') {
          return Response.json({ success: true, prompts: [VIDEO_PROMPT, IMAGE_PROMPT, SCRIPT_PROMPT, COMMUNITY_PROMPT] });
        }
        if (path.startsWith('/api/persona/pipeline')) return Response.json(pipelineBody());
        throw new Error(`unexpected fetch ${path}`);
      }),
    );
    renderSection();

    const videoCard = await screen.findByTestId('persona-prompt-linked-video-prompt');
    expect(videoCard).toHaveTextContent('Video prompt');
    expect(screen.getByTestId('persona-prompt-kind-video-prompt')).toHaveTextContent('Video');
    expect(screen.getByTestId('persona-prompt-pipeline-video-prompt')).toHaveTextContent(
      'Suggested on steps: Video generation, Edit',
    );
    expect(screen.getByTestId('persona-prompt-pipeline-image-prompt')).toHaveTextContent(
      'No current pipeline step matches this kind.',
    );
    expect(screen.getByTestId('persona-prompt-other-script-prompt')).toBeInTheDocument();
    expect(screen.queryByTestId('persona-prompt-other-community-prompt')).not.toBeInTheDocument();
    expect(screen.getByTestId('persona-prompts-library-link')).toHaveAttribute('href', '/prompts');
    expect(screen.getByTestId('persona-prompt-unlink-video-prompt')).toHaveTextContent('Unlink');
    expect(screen.getByTestId('persona-prompt-link-script-prompt')).toHaveTextContent('Link');
  });

  it('shows the no-own-prompts state when the listing only has community prompts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const path = String(input);
        if (path.startsWith('/api/prompts?source=own&personaId=')) {
          return Response.json({ success: true, prompts: [] });
        }
        if (path === '/api/prompts') {
          return Response.json({ success: true, prompts: [COMMUNITY_PROMPT] });
        }
        if (path.startsWith('/api/persona/pipeline')) return Response.json(pipelineBody());
        throw new Error(`unexpected fetch ${path}`);
      }),
    );
    renderSection();

    expect(await screen.findByTestId('persona-prompts-no-own')).toHaveTextContent('You have no prompts yet.');
    expect(screen.getByTestId('persona-prompts-no-own')).toContainElement(
      screen.getByRole('link', { name: 'Create a prompt' }),
    );
    expect(screen.queryByTestId('persona-prompts-all-linked')).not.toBeInTheDocument();
    expect(screen.queryByTestId('persona-prompt-other-community-prompt')).not.toBeInTheDocument();
  });

  it('links and unlinks prompts, preserving the other personas linked to the prompt', async () => {
    const linked = new Set<string>(['video-prompt']);
    const putBodies: Array<{ personaIds: string[] }> = [];
    const personasFor = (slug: string) => [
      { id: PERSONA_ID, name: 'Emma', linked: linked.has(slug) },
      { id: OTHER_PERSONA_ID, name: 'Lucas', linked: true },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path.startsWith('/api/prompts?source=own&personaId=')) {
          return Response.json({
            success: true,
            prompts: [VIDEO_PROMPT, SCRIPT_PROMPT].filter((prompt) => linked.has(prompt.slug)),
          });
        }
        if (path === '/api/prompts') {
          return Response.json({ success: true, prompts: [VIDEO_PROMPT, SCRIPT_PROMPT] });
        }
        if (path.startsWith('/api/persona/pipeline')) return Response.json(pipelineBody());
        if (path.startsWith('/api/prompts/') && path.endsWith('/personas')) {
          const slug = decodeURIComponent(path.slice('/api/prompts/'.length, -'/personas'.length));
          if (init?.method === 'PUT') {
            const body = JSON.parse(String(init.body)) as { personaIds: string[] };
            putBodies.push(body);
            if (body.personaIds.includes(PERSONA_ID)) linked.add(slug);
            else linked.delete(slug);
            return Response.json({ success: true, personas: personasFor(slug) });
          }
          return Response.json({ success: true, personas: personasFor(slug) });
        }
        throw new Error(`unexpected fetch ${path}`);
      }),
    );
    renderSection();

    fireEvent.click(await screen.findByTestId('persona-prompt-link-script-prompt'));
    await waitFor(() => expect(putBodies).toEqual([{ personaIds: [OTHER_PERSONA_ID, PERSONA_ID] }]));
    expect(await screen.findByTestId('persona-prompt-linked-script-prompt')).toBeInTheDocument();
    expect(screen.queryByTestId('persona-prompt-other-script-prompt')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('persona-prompt-unlink-script-prompt'));
    await waitFor(() => expect(putBodies).toHaveLength(2));
    expect(putBodies[1]).toEqual({ personaIds: [OTHER_PERSONA_ID] });
    expect(await screen.findByTestId('persona-prompt-other-script-prompt')).toBeInTheDocument();
  });

  it('explains a load failure and retries both prompt lists', async () => {
    let fail = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const path = String(input);
        if (path.startsWith('/api/prompts')) {
          if (fail) return Response.json({ success: false }, { status: 500 });
          return Response.json({ success: true, prompts: [] });
        }
        if (path.startsWith('/api/persona/pipeline')) return Response.json(pipelineBody());
        throw new Error(`unexpected fetch ${path}`);
      }),
    );
    renderSection();

    expect(await screen.findByTestId('persona-prompts-load-error')).toHaveTextContent(
      'Could not load this persona prompts. Try again.',
    );
    fail = false;
    fireEvent.click(screen.getByTestId('persona-prompts-retry'));
    expect(await screen.findByTestId('persona-prompts-linked-empty')).toHaveTextContent(
      'No prompt linked to this persona yet.',
    );
    expect(screen.getByTestId('persona-prompts-no-own')).toHaveTextContent('You have no prompts yet.');
    expect(screen.getByTestId('persona-prompts-library-link')).toHaveAttribute('href', '/prompts');
  });

  it('rolls the link back and shows an error when saving fails', async () => {
    const personasFor = (slug: string) => [
      { id: PERSONA_ID, name: 'Emma', linked: slug === 'video-prompt' },
      { id: OTHER_PERSONA_ID, name: 'Lucas', linked: false },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path.startsWith('/api/prompts?source=own&personaId=')) {
          return Response.json({ success: true, prompts: [VIDEO_PROMPT] });
        }
        if (path === '/api/prompts') {
          return Response.json({ success: true, prompts: [VIDEO_PROMPT, SCRIPT_PROMPT] });
        }
        if (path.startsWith('/api/persona/pipeline')) return Response.json(pipelineBody());
        if (path.startsWith('/api/prompts/') && path.endsWith('/personas')) {
          const slug = decodeURIComponent(path.slice('/api/prompts/'.length, -'/personas'.length));
          if (init?.method === 'PUT') return Response.json({ success: false }, { status: 500 });
          return Response.json({ success: true, personas: personasFor(slug) });
        }
        throw new Error(`unexpected fetch ${path}`);
      }),
    );
    renderSection();

    fireEvent.click(await screen.findByTestId('persona-prompt-link-script-prompt'));
    expect(await screen.findByTestId('persona-prompts-save-error')).toHaveTextContent(
      'Could not update the link. Try again.',
    );
    expect(screen.getByTestId('persona-prompt-other-script-prompt')).toBeInTheDocument();
    expect(screen.queryByTestId('persona-prompt-linked-script-prompt')).not.toBeInTheDocument();
  });
});
