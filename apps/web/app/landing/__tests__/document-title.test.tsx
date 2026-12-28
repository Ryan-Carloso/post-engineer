import '@testing-library/jest-dom/vitest';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LANDING_TITLE, LANDING_TITLE_EN } from '@/lib/seo';

const localeRef = vi.hoisted(() => ({ current: 'pt' as 'pt' | 'en' }));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: localeRef.current, setLocale: vi.fn() }),
}));

import { LandingDocumentTitle } from '../document-title';

describe('app/landing/document-title — browser title follows the UI locale', () => {
  it('uses the Portuguese SEO title in Portuguese', () => {
    localeRef.current = 'pt';
    render(<LandingDocumentTitle />);
    expect(document.title).toBe(LANDING_TITLE);
  });

  it('uses the English SEO title in English', () => {
    localeRef.current = 'en';
    render(<LandingDocumentTitle />);
    expect(document.title).toBe(LANDING_TITLE_EN);
    expect(document.title).toContain('publish AI personas on YouTube and Fanvue');
  });
});
