import { describe, it, expect } from 'vitest';
import { errorLabel } from '@/app/(main)/accounts/accounts-section-helpers';
import { useI18n } from '@/lib/i18n/provider';

type T = ReturnType<typeof useI18n>['t'];

const t: T = ((key: string, options?: { count?: number }) =>
  options?.count === undefined ? key : `${key}:${options.count}`) as T;

describe('errorLabel', () => {
  it('uses the singular key for one broken account', () => {
    expect(errorLabel(t, 1)).toBe('accounts.accountWithIssue:1');
  });

  it('uses the plural key for zero or several broken accounts', () => {
    expect(errorLabel(t, 0)).toBe('accounts.accountsWithIssues:0');
    expect(errorLabel(t, 2)).toBe('accounts.accountsWithIssues:2');
  });
});
