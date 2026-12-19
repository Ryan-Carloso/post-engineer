import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';

import { DeferredLoading } from '../deferred-loading';

describe('DeferredLoading', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows nothing before the delay so fast loads never flash a spinner', () => {
    render(<DeferredLoading loading label="Carregando"><p>body</p></DeferredLoading>);
    act(() => { vi.advanceTimersByTime(199); });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText('body')).toBeNull();
  });

  it('shows the labelled spinner once the delay passes', () => {
    render(<DeferredLoading loading label="Carregando"><p>body</p></DeferredLoading>);
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole('status', { name: 'Carregando' })).toBeInTheDocument();
    expect(screen.queryByText('body')).toBeNull();
  });

  it('passes the layout class to the spinner shell', () => {
    render(<DeferredLoading loading label="Carregando" className="py-6"><p>body</p></DeferredLoading>);
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole('status')).toHaveClass('py-6');
  });

  it('honours a custom delay', () => {
    render(<DeferredLoading loading label="Carregando" delayMs={50}><p>body</p></DeferredLoading>);
    act(() => { vi.advanceTimersByTime(50); });
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('fades the content in after a load and drops the spinner', () => {
    const { rerender, container } = render(<DeferredLoading loading label="Carregando"><p>body</p></DeferredLoading>);
    act(() => { vi.advanceTimersByTime(300); });
    rerender(<DeferredLoading loading={false} label="Carregando"><p>body</p></DeferredLoading>);
    expect(screen.getByText('body')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
    expect(container.firstElementChild).toHaveClass('animate-fade-in');
  });

  it('skips the fade when the data was already there on mount', () => {
    const { container } = render(<DeferredLoading loading={false} label="Carregando"><p>body</p></DeferredLoading>);
    expect(screen.getByText('body')).toBeInTheDocument();
    expect(container.firstElementChild).not.toHaveClass('animate-fade-in');
  });

  it('never shows the spinner when loading ends before the delay', () => {
    const { rerender } = render(<DeferredLoading loading label="Carregando"><p>body</p></DeferredLoading>);
    act(() => { vi.advanceTimersByTime(120); });
    rerender(<DeferredLoading loading={false} label="Carregando"><p>body</p></DeferredLoading>);
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('body')).toBeInTheDocument();
  });
});
