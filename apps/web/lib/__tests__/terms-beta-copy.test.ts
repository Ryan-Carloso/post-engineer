import { describe, expect, it } from 'vitest';
import { BETA_MONTHLY_POST_LIMIT, BETA_SEATS } from '@/lib/beta-limits';
import { legalI18nEn } from '@/lib/i18n/legal-i18n-en';
import { legalI18nPt } from '@/lib/i18n/legal-i18n-pt';

describe('terms of use — beta paragraph matches the beta rules', () => {
  it('states the enforced seats and monthly post limit in English', () => {
    expect(legalI18nEn.termsBody).toContain(`first ${BETA_SEATS} accounts are admitted automatically`);
    expect(legalI18nEn.termsBody).toContain(`up to ${BETA_MONTHLY_POST_LIMIT} posts per month`);
    expect(legalI18nEn.termsBody).not.toContain('granted manually');
  });

  it('states the enforced seats and monthly post limit in Portuguese', () => {
    expect(legalI18nPt.termsBody).toContain(`${BETA_SEATS} primeiras contas entram automaticamente`);
    expect(legalI18nPt.termsBody).toContain(`até ${BETA_MONTHLY_POST_LIMIT} posts por mês`);
    expect(legalI18nPt.termsBody).not.toContain('liberado manualmente');
  });
});
