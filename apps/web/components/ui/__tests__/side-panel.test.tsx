import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SidePanel } from '../side-panel';

const renderPanel = (open: boolean, onClose: () => void = vi.fn()) =>
  render(
    <SidePanel open={open} onClose={onClose} title="Posts on Sat" description="2 posts" closeLabel="Fechar">
      <p>Row content</p>
    </SidePanel>,
  );

describe('SidePanel', () => {
  it('renders nothing while closed', () => {
    renderPanel(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('Row content')).not.toBeInTheDocument();
  });

  it('is a dialog named by its title, with the description and children', async () => {
    renderPanel(true);
    const dialog = await screen.findByRole('dialog', { name: 'Posts on Sat' });
    expect(dialog).toHaveTextContent('2 posts');
    expect(dialog).toHaveTextContent('Row content');
  });

  it('closes from the button carrying the given label', async () => {
    const onClose = vi.fn();
    renderPanel(true, onClose);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Fechar' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('closes on Escape', async () => {
    const onClose = vi.fn();
    renderPanel(true, onClose);
    await screen.findByRole('dialog');
    await userEvent.setup().keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});
