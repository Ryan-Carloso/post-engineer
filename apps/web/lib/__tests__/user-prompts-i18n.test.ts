import { describe, expect, it } from 'vitest';
import { userPromptsStrings as userPromptsStringsEn } from '@/lib/i18n/locales/en/user-prompts';
import { userPromptsStrings as userPromptsStringsPt } from '@/lib/i18n/locales/pt/user-prompts';
import { dictionaries } from '@/lib/i18n';

describe('userPrompts strings', () => {
  it('have the same keys in English and Portuguese', () => {
    expect(Object.keys(userPromptsStringsPt.userPrompts).sort()).toEqual(Object.keys(userPromptsStringsEn.userPrompts).sort());
  });

  it('leave no string empty and keep the same placeholders in both languages', () => {
    const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    for (const [key, english] of Object.entries(userPromptsStringsEn.userPrompts)) {
      const portuguese = userPromptsStringsPt.userPrompts[key as keyof typeof userPromptsStringsPt.userPrompts];
      expect(english.length, `en ${key}`).toBeGreaterThan(0);
      expect(portuguese.length, `pt ${key}`).toBeGreaterThan(0);
      expect(placeholders(portuguese), `placeholders of ${key}`).toEqual(placeholders(english));
    }
  });

  it('are registered in both dictionaries', () => {
    expect(dictionaries.en.userPrompts.stepTitle).toBe('Your prompts');
    expect(dictionaries.pt.userPrompts.stepTitle).toBe('Seus prompts');
  });

  it('carries the version history and restore strings in both languages', () => {
    const keys = [
      'historyTitle', 'historyEmpty', 'historyCurrent', 'historyTitleThen', 'historyViewFull', 'historyHideFull', 'historyShowOlder',
      'restoreButton', 'restoreDialogTitle', 'restoreDialogBody', 'restoreConfirm', 'restoreCancel', 'restoreUnchanged', 'restoreDone',
      'errorVersionConflict', 'errorVersionNotFound',
    ] as const;
    for (const key of keys) {
      expect(userPromptsStringsEn.userPrompts[key].length, `en ${key}`).toBeGreaterThan(0);
      expect(userPromptsStringsPt.userPrompts[key].length, `pt ${key}`).toBeGreaterThan(0);
    }
    expect(userPromptsStringsEn.userPrompts.restoreDialogBody).toContain('{next}');
    expect(userPromptsStringsPt.userPrompts.restoreDialogBody).toContain('{next}');
    expect(userPromptsStringsEn.userPrompts.restoreDone).toContain('{version}');
    expect(userPromptsStringsPt.userPrompts.restoreDone).toContain('{version}');
  });
});
