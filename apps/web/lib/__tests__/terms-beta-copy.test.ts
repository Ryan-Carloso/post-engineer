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

  it('does not promise deletion of data outside Post Engineer in English', () => {
    expect(legalI18nEn.privacyBody).not.toContain('all associated data');
    expect(legalI18nEn.privacyBody).toContain('already published on social networks stays there');
    expect(legalI18nEn.privacyBody).toContain('analytics records');
    expect(legalI18nEn.privacyBody).toContain('revoke it in that network');
  });

  it('does not promise deletion of data outside Post Engineer in Portuguese', () => {
    expect(legalI18nPt.privacyBody).not.toContain('todos os dados associados');
    expect(legalI18nPt.privacyBody).toContain('já publicado nas redes sociais continua lá');
    expect(legalI18nPt.privacyBody).toContain('registros de analytics');
    expect(legalI18nPt.privacyBody).toContain('revogar nas configurações dessa rede');
  });

  it('names every sign-in method in the English privacy policy', () => {
    expect(legalI18nEn.privacyBody).toContain('GitHub');
    expect(legalI18nEn.privacyBody).toContain('Google');
    expect(legalI18nEn.privacyBody).toContain('email and password');
  });

  it('names every sign-in method in the Portuguese privacy policy', () => {
    expect(legalI18nPt.privacyBody).toContain('GitHub');
    expect(legalI18nPt.privacyBody).toContain('Google');
    expect(legalI18nPt.privacyBody).toContain('email e senha');
  });

  it('states the enforced seats and monthly post limit in Portuguese', () => {
    expect(legalI18nPt.termsBody).toContain(`beta grátis com ${BETA_SEATS} vagas`);
    expect(legalI18nPt.termsBody).toContain('ocupam uma vaga automaticamente');
    expect(legalI18nPt.termsBody).toContain('passa para a próxima conta que pedir');
    expect(legalI18nPt.termsBody).toContain(`até ${betaMonthlyPostLimitLabel()} posts por mês`);
    expect(legalI18nPt.termsBody).not.toContain('liberado manualmente');
  });
});
