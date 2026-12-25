import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/provider';
import { GITHUB_URL, WHATSAPP_GROUP_URL, whatsappUrl } from '@/lib/public-links';
import { CommunityLinks } from '../community-links';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => '/account' }));

describe('CommunityLinks', () => {
  it('opens support, the group and the GitHub star in a new tab', () => {
    render(<I18nProvider><CommunityLinks /></I18nProvider>);
    expect(screen.getByTestId('community-whatsapp')).toHaveTextContent('Suporte no WhatsApp');
    expect(screen.getByTestId('community-whatsapp').getAttribute('href')).toMatch(whatsappUrl().split('?')[0]);
    expect(screen.getByTestId('community-whatsapp-group')).toHaveAttribute('href', WHATSAPP_GROUP_URL);
    expect(screen.getByTestId('community-github-star')).toHaveAttribute('href', GITHUB_URL);
    for (const id of ['community-whatsapp', 'community-whatsapp-group', 'community-github-star']) {
      expect(screen.getByTestId(id)).toHaveAttribute('target', '_blank');
      expect(screen.getByTestId(id)).toHaveAttribute('rel', 'noreferrer');
    }
  });
});
