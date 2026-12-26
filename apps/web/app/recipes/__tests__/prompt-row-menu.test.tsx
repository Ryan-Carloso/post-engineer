import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptRowMenu } from '../components/prompt-row-menu';

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: (key: string) => key, locale: 'en' }) }));

const ANA = '11111111-1111-4111-8111-111111111111';
const BETO = '22222222-2222-4222-8222-222222222222';
const PERSONAS = [
  { id: ANA, name: 'Ana', linked: true },
  { id: BETO, name: 'Beto', linked: false },
];
const fetchMock = vi.fn<typeof fetch>();
const onToggleVisibility = vi.fn();

function answer(personas: typeof PERSONAS, saveStatus = 200): void {
  let stored = personas;
  fetchMock.mockImplementation(async (_input, init) => {
    if (init?.method === undefined || init.method === 'GET') return Response.json({ success: true, personas: stored });
    if (saveStatus !== 200) return Response.json({ success: false }, { status: saveStatus });
    stored = PERSONAS.map((persona) => ({ ...persona, linked: true }));
    return Response.json({ success: true, personas: stored });
  });
}

async function openPersonas(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PromptRowMenu slug="hook" title="Hook" isPublic={false} busy={false} onToggleVisibility={onToggleVisibility} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByTestId('user-prompt-menu-hook'));
  screen.getByTestId('user-prompt-personas-hook').focus();
  await user.keyboard('{ArrowRight}');
  return user;
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  onToggleVisibility.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PromptRowMenu', () => {
  it('links another persona without closing the menu', async () => {
    answer(PERSONAS);
    const user = await openPersonas();
    expect(await screen.findByRole('menuitemcheckbox', { name: 'Ana' })).toBeChecked();
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Beto' }));
    await waitFor(() => expect(screen.getByRole('menuitemcheckbox', { name: 'Beto' })).toBeChecked());
    const save = fetchMock.mock.calls.find(([, init]) => init?.method !== undefined && init.method !== 'GET');
    expect(JSON.parse(String(save?.[1]?.body))).toEqual({ personaIds: [ANA, BETO] });
  });

  it('says when the change could not be saved', async () => {
    answer(PERSONAS, 500);
    const user = await openPersonas();
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Beto' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('userPrompts.personasSaveError');
  });

  it('says when there is no persona yet', async () => {
    answer([]);
    await openPersonas();
    expect(await screen.findByText('userPrompts.personasEmpty')).toBeInTheDocument();
  });

  it('changes the visibility from the first item', async () => {
    answer(PERSONAS);
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PromptRowMenu slug="hook" title="Hook" isPublic busy={false} onToggleVisibility={onToggleVisibility} />
      </QueryClientProvider>,
    );
    await user.click(screen.getByTestId('user-prompt-menu-hook'));
    await user.click(screen.getByRole('menuitem', { name: 'userPrompts.makePrivate' }));
    expect(onToggleVisibility).toHaveBeenCalledOnce();
  });
});
