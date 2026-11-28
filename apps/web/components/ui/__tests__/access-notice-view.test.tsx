import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { dictionaries } from '@/lib/i18n';
import type { Locale } from '@/lib/i18n/types';

const localeRef = vi.hoisted(() => ({ current: 'en' as 'en' | 'pt' }));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string) => {
      const value = key
        .split('.')
        .reduce<unknown>((node, part) => (typeof node === 'object' && node !== null ? Reflect.get(node, part) : undefined), dictionaries[localeRef.current]);
      return typeof value === 'string' ? value : key;
    },
    locale: localeRef.current,
  }),
}));

import { AccessNoticeView } from '../access-notice-view';

const CONTACT = 'https://wa.me/000000000';
const DISCORD = 'https://discord.gg/test';

function status(overrides: { active: boolean; reason: 'beta' | 'subscription' | 'none' }) {
  return { endsAt: 'x', ...overrides };
}

function renderNotice(locale: Locale, overrides: { active: boolean; reason: 'beta' | 'subscription' | 'none' }) {
  localeRef.current = locale;
  return render(<AccessNoticeView status={status(overrides)} contactUrl={CONTACT} discordUrl={DISCORD} />);
}

describe('AccessNoticeView', () => {
  it('shows no banner to an account waiting for a beta seat', () => {
    const { container } = renderNotice('en', { active: false, reason: 'beta' });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows no banner when a beta seat was revoked', () => {
    const { container } = renderNotice('pt', { active: false, reason: 'beta' });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing for an admitted beta account', () => {
    const { container } = renderNotice('en', { active: true, reason: 'beta' });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing for an active paid subscription', () => {
    const { container } = renderNotice('en', { active: true, reason: 'subscription' });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the subscription card, not the beta copy, when a paid account lapses', () => {
    renderNotice('en', { active: false, reason: 'none' });
    expect(screen.getByTestId('access-inactive-card')).toHaveTextContent('Your subscription is inactive');
    expect(screen.getByTestId('access-contact-link')).toHaveTextContent('Contact us on WhatsApp ↗');
    expect(screen.getByTestId('access-contact-link')).toHaveAttribute('href', CONTACT);
    expect(screen.getByTestId('access-discord-link')).toHaveAttribute('href', DISCORD);
    for (const id of ['access-discord-link', 'access-contact-link']) {
      expect(screen.getByTestId(id)).toHaveAttribute('target', '_blank');
      expect(screen.getByTestId(id)).toHaveAttribute('rel', 'noreferrer');
    }
  });
});
