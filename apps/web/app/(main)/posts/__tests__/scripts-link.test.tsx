import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string, vars?: Record<string, string | number>) => (vars === undefined ? key : `${key} ${JSON.stringify(vars)}`),
  }),
}));

const drafts = vi.hoisted(() => ({ value: { data: undefined as { scripts: unknown[]; truncated: boolean } | undefined } }));
vi.mock('@/lib/video-scripts-client', () => ({ useDraftScriptsQuery: () => drafts.value }));

import { ScriptsLinkButton } from '../scripts-link';

afterEach(cleanup);

describe('ScriptsLinkButton', () => {
  it('links to the scripts page with the draft count', () => {
    drafts.value = { data: { scripts: [{}, {}], truncated: false } };
    render(<ScriptsLinkButton />);
    const link = screen.getByTestId('scripts-link');
    expect(link).toHaveAttribute('href', '/posts/scripts');
    expect(link).toHaveTextContent('scripts.entryCount {"count":2}');
  });

  it('shows the plain label while loading or when no draft waits', () => {
    drafts.value = { data: undefined };
    render(<ScriptsLinkButton />);
    expect(screen.getByTestId('scripts-link')).toHaveTextContent('scripts.entry');
    expect(screen.getByTestId('scripts-link')).not.toHaveTextContent('count');
  });
});
