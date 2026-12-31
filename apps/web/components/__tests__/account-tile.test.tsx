import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import AccountCard, { type AccountCardProps } from '@/components/account-card';
import { AccountTileContext } from '@/components/account-tile';
import { I18nProvider } from '@/lib/i18n/provider';

vi.mock('@/lib/client-analytics', () => ({ trackClientEvent: vi.fn() }));

function renderTile(props: Partial<AccountCardProps> = {}, removeLabel: string | null = 'Tirar'): HTMLElement {
  render(
    <I18nProvider>
      <AccountTileContext.Provider value={{ removeLabel }}>
        <AccountCard type="3speak" name="Projeto Europa" showDisconnect onDisconnect={vi.fn()} onReconnect={vi.fn()} {...props} />
      </AccountTileContext.Provider>
    </I18nProvider>,
  );
  return screen.getByTestId('account-card');
}

afterEach(cleanup);

describe('AccountTile', () => {
  it.each<[string, Partial<AccountCardProps>]>([
    ['healthy', {}],
    ['broken', { error: true }],
    ['paused', { notice: 'Pausado — retoma sozinho' }],
    ['long name', { name: 'Um canal com nome gigante '.repeat(10) }],
  ])('keeps the fixed height when %s', (_state, props) => {
    expect(renderTile(props)).toHaveClass('h-16');
  });

  it('cuts a long name with an ellipsis and keeps the whole name on hover', () => {
    const name = 'Um canal com nome gigante de verdade';
    renderTile({ name });
    expect(screen.getByText(name)).toHaveClass('truncate');
    expect(screen.getByText(name)).toHaveAttribute('title', name);
  });

  it('offers only reconnect on a broken account', () => {
    renderTile({ error: true });
    expect(screen.getByTestId('3speak-reconnect-button')).toBeInTheDocument();
    expect(screen.getByTestId('3speak-reconnect-button')).toHaveClass('hover:bg-destructive-solid', 'hover:text-destructive-foreground');
    expect(screen.queryByTestId('3speak-remove-button')).toBeNull();
  });

  it('explains a pause and still lets the account be removed', () => {
    renderTile({ notice: 'Pausado — retoma sozinho' });
    expect(screen.getByTestId('account-notice')).toHaveTextContent('Pausado — retoma sozinho');
    expect(screen.getByTestId('3speak-remove-button')).toBeInTheDocument();
  });

  it('keeps the fixed height with an extra action, which a broken account hides', () => {
    const onClick = vi.fn();
    const tileAction = { label: 'Escolher pasta', icon: <svg />, attention: true, onClick };
    expect(renderTile({ tileAction })).toHaveClass('h-16');
    const action = screen.getByRole('button', { name: 'Escolher pasta' });
    expect(action).toHaveClass('text-warning');
    fireEvent.click(action);
    expect(onClick).toHaveBeenCalledOnce();
    cleanup();
    renderTile({ tileAction, error: true });
    expect(screen.queryByRole('button', { name: 'Escolher pasta' })).toBeNull();
  });
});
