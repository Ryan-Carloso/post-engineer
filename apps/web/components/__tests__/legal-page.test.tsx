import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => (key === 'legal.privacyBody' ? 'First paragraph.\n\nSecond paragraph.' : key) }),
}));
vi.mock('@/components/site-footer', () => ({ default: () => <footer data-testid="footer" /> }));

import PrivacyPage from '@/app/privacy/page';


describe('LegalPage', () => {
  it('renders the privacy title, date and one paragraph per blank-line block', () => {
    render(<PrivacyPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('legal.privacyTitle');
    expect(screen.getByText('legal.privacyUpdated')).toBeInTheDocument();
    expect(screen.getByText('First paragraph.')).toBeInTheDocument();
    expect(screen.getByText('Second paragraph.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'madebyryandev@gmail.com' })).toHaveAttribute('href', 'mailto:madebyryandev@gmail.com');
    expect(screen.getByTestId('footer')).toBeInTheDocument();
  });

  it('sets the browser title from the localized page title', () => {
    render(<PrivacyPage />);
    expect(document.title).toBe('legal.privacyTitle — Post Engineer');
  });

});
