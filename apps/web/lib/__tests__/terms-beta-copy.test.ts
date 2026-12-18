import { describe, expect, it } from 'vitest';
import { BETA_SEATS, betaMonthlyPostLimitLabel } from '@/lib/beta-limits';
import { legalI18nEn } from '@/lib/i18n/locales/en/legal';
import { legalI18nPt } from '@/lib/i18n/locales/pt/legal';

describe('terms of use — beta paragraph matches the beta rules', () => {
  it('states the enforced seats and monthly post limit in English', () => {
    expect(legalI18nEn.termsBody).toContain(`free beta with ${BETA_SEATS} seats`);
    expect(legalI18nEn.termsBody).toContain('take a seat automatically');
    expect(legalI18nEn.termsBody).toContain('goes to the next account that asks for one');
    expect(legalI18nEn.termsBody).toContain(`up to ${betaMonthlyPostLimitLabel()} posts per month`);
    expect(legalI18nEn.termsBody).not.toContain('granted manually');
  });

  it('states the enforced seats and monthly post limit in Portuguese', () => {
    expect(legalI18nPt.termsBody).toContain(`beta grátis com ${BETA_SEATS} vagas`);
    expect(legalI18nPt.termsBody).toContain('ocupam uma vaga automaticamente');
    expect(legalI18nPt.termsBody).toContain('passa para a próxima conta que pedir');
    expect(legalI18nPt.termsBody).toContain(`até ${betaMonthlyPostLimitLabel()} posts por mês`);
    expect(legalI18nPt.termsBody).not.toContain('liberado manualmente');
  });
});
