import { describe, expect, it } from 'vitest';

import LegalPage from '@/components/legal-page';

import PrivacyPage, { metadata } from '../page';

describe('privacy page', () => {
  it('ships the Portuguese legal title in the server-rendered head', () => {
    expect(metadata.title).toBe('Política de Privacidade — Post Engineer');
  });

  it('renders the legal page with the privacy copy keys', () => {
    const element = PrivacyPage();

    expect(element.type).toBe(LegalPage);
    expect(element.props).toMatchObject({
      titleKey: 'legal.privacyTitle',
      updatedKey: 'legal.privacyUpdated',
      bodyKey: 'legal.privacyBody',
    });
  });
});
