import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const serverSignedIn = vi.fn();

vi.mock('@/lib/server-signed-in', () => ({
  serverSignedIn: (scope: string) => serverSignedIn(scope),
}));

vi.mock('@/lib/self-hosted', () => ({
  isSelfHosted: () => true,
}));

vi.mock('@/components/session-gate', () => ({
  SessionGate: ({
    selfHosted,
    initialSignedIn,
    children,
  }: {
    selfHosted: boolean;
    initialSignedIn?: boolean;
    children: React.ReactNode;
  }) => (
    <div
      data-testid="session-gate"
      data-self-hosted={String(selfHosted)}
      data-initial-signed-in={String(initialSignedIn)}
    >
      {children}
    </div>
  ),
}));

import RecipesLayout from '../layout';

describe('/recipes layout', () => {
  beforeEach(() => {
    serverSignedIn.mockReset();
  });

  it('passes a server-verified session to the gate so the first paint is the app shell', async () => {
    serverSignedIn.mockResolvedValue(true);
    render(await RecipesLayout({ children: <p>content</p> }));
    const gate = screen.getByTestId('session-gate');
    expect(serverSignedIn).toHaveBeenCalledWith('[recipes]');
    expect(gate).toHaveAttribute('data-self-hosted', 'true');
    expect(gate).toHaveAttribute('data-initial-signed-in', 'true');
    expect(gate).toContainElement(screen.getByText('content'));
  });

  it('passes a signed-out server verdict to the gate so the first paint is the public frame', async () => {
    serverSignedIn.mockResolvedValue(false);
    render(await RecipesLayout({ children: <p>content</p> }));
    expect(screen.getByTestId('session-gate')).toHaveAttribute('data-initial-signed-in', 'false');
  });
});
