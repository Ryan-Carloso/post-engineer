import { describe, expect, it } from 'vitest';

import LegalPage from '@/components/legal-page';

import TermsPage, { metadata } from '../page';

describe('terms page', () => {
  it('ships the Portuguese legal title in the server-rendered head', () => {
    expect(metadata.title).toBe('Termos de Serviço — Post Engineer');
  });

  it('renders the legal page with the terms copy keys', () => {
    const element = TermsPage();

    expect(element.type).toBe(LegalPage);
    expect(element.props).toMatchObject({
      titleKey: 'legal.termsTitle',
      updatedKey: 'legal.termsUpdated',
      bodyKey: 'legal.termsBody',
    });
  });
});
