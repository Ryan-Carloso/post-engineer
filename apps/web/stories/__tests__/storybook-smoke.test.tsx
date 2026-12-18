import '@testing-library/jest-dom/vitest';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import * as skeletonBlocks from '../skeletons-blocks.stories';
import * as skeletonRoutes from '../skeletons-routes.stories';
import * as uiPrimitives from '../ui-primitives.stories';
import { Accounts, DayCards } from '../skeletons-routes.stories';
import { PageLoading, Title } from '../skeletons-blocks.stories';
import { I18nProvider } from '@/lib/i18n/provider';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PersonaMockupStory, Platforms } from '../landing.stories';
import { DetailHeaderStory, DetailNotFoundStory } from '../posts.stories';
import { ButtonStory } from '../ui-primitives.stories';
import { Coverage } from '../welcome.stories';

function renderStory(story: { render?: (args: never) => React.ReactNode }, args: unknown = {}): React.ReactNode {
  if (!story.render) throw new Error('story sem render');
  return story.render(args as never);
}

describe('storybook config', () => {
  it('loads the local stories and uses the react-vite framework', () => {
    const main = readFileSync(join(import.meta.dirname, '../../.storybook/main.ts'), 'utf8');
    expect(main).toContain('@storybook/react-vite');
    expect(main).toContain('../stories/**/*.stories.@(ts|tsx)');
    expect(main).toContain('@tailwindcss/vite');
  });
});

describe('all foundation stories render', () => {
  const modules = [
    ['skeletons-blocks', skeletonBlocks],
    ['skeletons-routes', skeletonRoutes],
    ['ui-primitives', uiPrimitives],
  ] as const;

  for (const [moduleName, mod] of modules) {
    for (const [exportName, story] of Object.entries(mod)) {
      if (exportName === 'default') continue;
      it(`${moduleName}.${exportName}`, () => {
        const candidate = story as { args?: unknown; render?: (args: never) => React.ReactNode };
        if (typeof candidate.render !== 'function') return;
        const { container, unmount } = render(
          <I18nProvider>{renderStory(candidate, candidate.args ?? {})}</I18nProvider>,
        );
        expect(container.firstChild).not.toBeNull();
        unmount();
      });
    }
  }
});

describe('skeleton stories', () => {
  it('Title draws skeleton-shimmer blocks', () => {
    const { container } = render(<>{renderStory(Title as never, { icon: true })}</>);
    expect(container.querySelectorAll('.skeleton-shimmer').length).toBeGreaterThanOrEqual(3);
  });

  it('PageLoading keeps the aria-busy semantics', () => {
    const { container } = render(<>{renderStory(PageLoading as never)}</>);
    expect(container.querySelector('[data-page-loading-skeleton]')).toHaveAttribute('aria-busy', 'true');
    expect(container.querySelectorAll('[data-skeleton-card]')).toHaveLength(6);
  });

  it('Accounts draws the route fallback', () => {
    const { container } = render(<>{renderStory(Accounts as never)}</>);
    expect(container.querySelector('[data-route-loading="accounts"]')).toHaveAttribute('aria-busy', 'true');
  });

  it('DayCards renders the fixed two-card skeleton', () => {
    const { container } = render(<>{renderStory(DayCards as never)}</>);
    expect(container.querySelectorAll('[data-skeleton-day-card]')).toHaveLength(2);
  });
});

describe('dedicated api mocks', () => {
  it('answers api-keys, personas and gate without network', async () => {
    const { installStorybookApiMocks, uninstallStorybookApiMocks } = await import('../../.storybook/api-mocks');
    installStorybookApiMocks();
    try {
      const keysRes = await fetch('/api/api-keys');
      const keysBody = (await keysRes.json()) as { keys: unknown[] };
      expect(keysBody.keys).toHaveLength(3);
      const personasRes = await fetch('/api/persona/list');
      const personasBody = (await personasRes.json()) as { personas: unknown[] };
      expect(personasBody.personas).toHaveLength(2);
      const gateRes = await fetch('/api/pipeline/items?gate=1');
      const gateBody = (await gateRes.json()) as { items: unknown[] };
      expect(gateBody.items).toHaveLength(2);
    } finally {
      uninstallStorybookApiMocks();
    }
  });
});

describe('ui stories', () => {
  it('Button applies the variant from args', () => {
    const { container } = render(
      <>{renderStory(ButtonStory as never, { label: 'Agendar', variant: 'destructive', size: 'sm', disabled: false })}</>,
    );
    const button = container.querySelector('button');
    expect(button).toHaveTextContent('Agendar');
    expect(button?.className).toContain('bg-destructive');
  });

  it('extracted Landing renders mockup and platforms with i18n', () => {
    const mockup = render(
      <I18nProvider>{renderStory(PersonaMockupStory as never)}</I18nProvider>,
    );
    expect(mockup.container).toHaveTextContent('Luna');
    mockup.unmount();
    const platforms = render(<I18nProvider>{renderStory(Platforms as never)}</I18nProvider>);
    expect(platforms.container.querySelector('section')).not.toBeNull();
    expect(platforms.container.textContent?.length).toBeGreaterThan(10);
  });

  it('extracted Posts render header and not found', () => {
    const header = render(
      <I18nProvider>
        {renderStory(DetailHeaderStory as never, {
          title: 'Vídeo da manhã',
          canEdit: true,
          statusLabel: 'Agendado',
          statusStyle: 'bg-success-soft',
          celebrating: true,
        })}
      </I18nProvider>,
    );
    expect(header.container).toHaveTextContent('Vídeo da manhã');
    expect(header.container.querySelector('[data-testid="published-success"]')).not.toBeNull();
    header.unmount();
    const notFound = render(
      <I18nProvider>{renderStory(DetailNotFoundStory as never, { message: 'Sumiu', detail: '' })}</I18nProvider>,
    );
    expect(notFound.container).toHaveTextContent('Sumiu');
  });

  it('Coverage lists the queue by page', () => {
    const { container } = render(<>{renderStory(Coverage as never)}</>);
    expect(container).toHaveTextContent('PR por página');
    expect(container).toHaveTextContent('landing');
  });
});
