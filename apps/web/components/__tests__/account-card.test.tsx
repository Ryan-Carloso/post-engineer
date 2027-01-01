import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/lib/account-card-telemetry', () => ({
  reportAccountCardDisplay: vi.fn(),
}));

import AccountCard from '@/components/account-card';
import { reportAccountCardDisplay } from '@/lib/account-card-telemetry';

vi.mock('next/image', () => ({
  default: ({ unoptimized, ...props }: Record<string, unknown>) =>
    React.createElement('img', {
      alt: props.alt,
      src: props.src,
      'data-unoptimized': unoptimized === true ? 'true' : undefined,
      ...props,
    }),
}));

vi.mock('@/lib/ui', () => ({
  INPUT_CLASS: '',
  TrashIcon: () => React.createElement('span', { 'data-testid': 'trash-icon' }, '🗑'),
}));

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string) => key;
  return {
    useI18n: () => ({ t, locale: 'pt', setLocale: vi.fn() }),
  };
});

describe('AccountCard', () => {
  const baseProps = {
    type: 'youtube' as const,
    name: 'Meu Canal',
  };

  it('uses initials when there is no thumbnail (YouTube)', () => {
    render(<AccountCard {...baseProps} />);
    expect(screen.getByRole('img', { name: 'Meu Canal' }).textContent).toBe('ME');
  });

  it('uses initials when there is no thumbnail (Instagram)', () => {
    render(<AccountCard type="instagram" name="@perfil" />);
    expect(screen.getByRole('img', { name: '@perfil' }).textContent).toBe('PE');
  });

  it('renders the full-card thumbnail straight from the provider host, without the optimizer', () => {
    render(<AccountCard {...baseProps} thumbnail="https://yt3.ggpht.com/avatar.jpg" />);
    const image = screen.getByRole('img', { name: 'Meu Canal' });
    expect(image.getAttribute('src')).toBe('https://yt3.ggpht.com/avatar.jpg');
    expect(image.getAttribute('data-unoptimized')).toBe('true');
  });

  it('renders the compact-card thumbnail straight from the provider host, without the optimizer', () => {
    render(<AccountCard type="instagram" name="@perfil" compact thumbnail="https://scontent.cdninstagram.com/avatar.jpg" />);
    const image = screen.getByRole('img', { name: '@perfil' });
    expect(image.getAttribute('src')).toBe('https://scontent.cdninstagram.com/avatar.jpg');
    expect(image.getAttribute('data-unoptimized')).toBe('true');
  });

  it('uses initials when the thumbnail fails to load', () => {
    render(<AccountCard {...baseProps} thumbnail="https://img.example/avatar.jpg" />);
    fireEvent.error(screen.getByRole('img', { name: 'Meu Canal' }));
    expect(screen.getByRole('img', { name: 'Meu Canal' }).textContent).toBe('ME');
  });

  it('retries the thumbnail when the thumbnail URL changes after a failure', () => {
    const { rerender } = render(<AccountCard {...baseProps} thumbnail="https://img.example/old.jpg" />);
    fireEvent.error(screen.getByRole('img', { name: 'Meu Canal' }));
    expect(screen.getByRole('img', { name: 'Meu Canal' }).tagName).toBe('SPAN');
    rerender(<AccountCard {...baseProps} thumbnail="https://img.example/new.jpg" />);
    const image = screen.getByRole('img', { name: 'Meu Canal' });
    expect(image.tagName).toBe('IMG');
    expect(image.getAttribute('src')).toBe('https://img.example/new.jpg');
  });

  it('resets the compact avatar failure when its thumbnail changes', () => {
    const { rerender } = render(<AccountCard {...baseProps} compact thumbnail="https://img.example/old.jpg" />);
    fireEvent.error(screen.getByRole('img', { name: 'Meu Canal' }));
    expect(screen.getByRole('img', { name: 'Meu Canal' }).tagName).toBe('SPAN');
    rerender(<AccountCard {...baseProps} compact thumbnail="https://img.example/new.jpg" />);
    expect(screen.getByRole('img', { name: 'Meu Canal' }).tagName).toBe('IMG');
  });

  describe('selection mode (onSelect)', () => {

    it('reflects selected={true} on the checkbox', () => {
      render(<AccountCard {...baseProps} onSelect={() => {}} selected />);
      expect((screen.getByTestId('account-card-select') as HTMLInputElement).checked).toBe(true);
    });

  });

  describe('error state', () => {
    it('shows only the reconnect action on a broken card', () => {
      render(<AccountCard {...baseProps} error onReconnect={() => {}} showDisconnect onDisconnect={() => {}} />);
      expect(screen.getByTestId('youtube-reconnect-button')).toBeTruthy();
      expect(screen.queryByTestId('youtube-disconnect-button')).toBeNull();
    });

    it('replaces the secondary line with the invalid-token message', () => {
      render(<AccountCard {...baseProps} email="canal@example.com" error onReconnect={() => {}} />);
      expect(screen.getByText('accounts.tokenInvalid')).toBeTruthy();
      expect(screen.queryByText('canal@example.com')).toBeNull();
    });

    it('uses a red border and a red status dot on a broken card', () => {
      const { container } = render(<AccountCard {...baseProps} error onReconnect={() => {}} />);
      expect(container.querySelector('[data-testid="account-card"]')?.className).toContain('border-destructive');
      expect(screen.getByRole('img', { name: 'accounts.tokenInvalid' }).className).toContain('bg-destructive-solid');
      expect(screen.getByTestId('youtube-reconnect-button').className).toContain('hover:bg-destructive-solid');
      expect(screen.getByTestId('youtube-reconnect-button').className).toContain('hover:text-destructive-foreground');
    });

    it('shows a green status dot with the connected label on a healthy card', () => {
      render(<AccountCard {...baseProps} />);
      const dot = screen.getByRole('img', { name: 'accounts.connectedAccount' });
      expect(dot.className).toContain('size-2');
      expect(dot.className).toContain('shrink-0');
      expect(dot.className).toContain('rounded-full');
      expect(dot.className).toContain('bg-emerald-500');
    });

    it('keeps the trash button and no reconnect action on a healthy card', () => {
      render(<AccountCard {...baseProps} showDisconnect onDisconnect={() => {}} />);
      expect(screen.getByTestId('youtube-disconnect-button')).toBeTruthy();
      expect(screen.queryByTestId('youtube-reconnect-button')).toBeNull();
    });

    it('shows neither action on a broken card without a reconnect handler', () => {
      render(<AccountCard {...baseProps} error showDisconnect onDisconnect={() => {}} />);
      expect(screen.queryByTestId('youtube-reconnect-button')).toBeNull();
      expect(screen.queryByTestId('youtube-disconnect-button')).toBeNull();
    });

    it('shows the reconnect badge for a dead login and never a raw provider error', () => {
      render(<AccountCard {...baseProps} error onReconnect={() => {}} />);
      expect(screen.getByText('accounts.tokenInvalid')).toBeTruthy();
      expect(screen.getByTestId('youtube-reconnect-button').textContent).toBe('accounts.reconnect');
      expect(screen.queryByText(/invalid_credentials|401|OAuthException/)).toBeNull();
    });

    it('shows no trash when the disconnect handler is missing', () => {
      render(<AccountCard {...baseProps} showDisconnect />);
      expect(screen.queryByTestId('youtube-disconnect-button')).toBeNull();
    });

  });

  describe('display telemetry', () => {
    beforeEach(() => {
      vi.mocked(reportAccountCardDisplay).mockClear();
    });

    it('reports the painted label', () => {
      render(<AccountCard {...baseProps} email="canal@example.com" />);
      expect(reportAccountCardDisplay).toHaveBeenCalledWith(expect.objectContaining({
        provider: 'youtube',
        shownLabel: 'Meu Canal',
        secondaryLabel: 'canal@example.com',
        compact: false,
        thumbnailFailed: false,
      }));
    });

    it('reports a thumbnail load failure', () => {
      render(<AccountCard {...baseProps} thumbnail="https://cdn.example/a.jpg" />);
      fireEvent.error(screen.getByRole('img', { name: 'Meu Canal' }));
      expect(reportAccountCardDisplay).toHaveBeenCalledWith(expect.objectContaining({
        thumbnailFailed: true,
        thumbnailUrl: 'https://cdn.example/a.jpg',
      }));
    });

  });

  describe('resize observation', () => {
    function installObserver() {
      const observe = vi.fn();
      const disconnect = vi.fn();
      let notify = (): void => {};
      class ResizeObserverStub {
        constructor(callback: () => void) {
          notify = callback;
        }
        observe = observe;
        unobserve = vi.fn();
        disconnect = disconnect;
      }
      vi.stubGlobal('ResizeObserver', ResizeObserverStub);
      return { observe, disconnect, fire: () => notify() };
    }

    beforeEach(() => {
      vi.mocked(reportAccountCardDisplay).mockClear();
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('publishes again when the card resizes', () => {
      const observer = installObserver();
      render(<AccountCard {...baseProps} />);
      expect(observer.observe).toHaveBeenCalled();
      const before = vi.mocked(reportAccountCardDisplay).mock.calls.length;
      observer.fire();
      expect(vi.mocked(reportAccountCardDisplay).mock.calls).toHaveLength(before + 1);
    });

    it('disconnects the observer when the card unmounts', () => {
      const observer = installObserver();
      const view = render(<AccountCard {...baseProps} />);
      view.unmount();
      expect(observer.disconnect).toHaveBeenCalled();
    });

    it('skips observation when ResizeObserver is missing', () => {
      vi.stubGlobal('ResizeObserver', undefined);
      expect(() => render(<AccountCard {...baseProps} />)).not.toThrow();
      expect(reportAccountCardDisplay).toHaveBeenCalledTimes(1);
    });
  });
});
