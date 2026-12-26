import '@testing-library/jest-dom/vitest';
import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const loaded = vi.hoisted((): string[] => []);

vi.mock('@/components/session-gate', () => {
  loaded.push('session-gate');
  return { SessionGate: ({ children }: { children: React.ReactNode }) => <>{children}</> };
});

vi.mock('@/components/not-found-view', () => {
  loaded.push('not-found-view');
  return { NotFoundView: () => <div data-testid="not-found-view" /> };
});

import NotFound from '../not-found';

it('loads the session gate and the 404 view only when the 404 renders, behind an empty main frame', async () => {
  expect(loaded).toEqual([]);

  render(<NotFound />);
  expect(screen.getByRole('main')).toBeEmptyDOMElement();

  expect(await screen.findByTestId('not-found-view')).toBeInTheDocument();
  expect([...loaded].sort()).toEqual(['not-found-view', 'session-gate']);
});
