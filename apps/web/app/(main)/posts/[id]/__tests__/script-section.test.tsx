import '@testing-library/jest-dom/vitest';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: 'en',
  }),
}));

import { ScriptSection } from '../script-section';

function script(status: string) {
  return { id: 's1', title: 'My script', hook: 'A hook', status };
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('ScriptSection', () => {
  it.each([
    ['ready', 'posts.scriptStatusReady'],
    ['discarded', 'posts.scriptStatusDiscarded'],
    ['used', 'posts.scriptStatusUsed'],
    ['in_production', 'posts.scriptStatusInProduction'],
  ])('localizes the %s script status', (status, label) => {
    render(<ScriptSection script={script(status)} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});
