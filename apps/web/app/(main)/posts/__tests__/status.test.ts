import { describe, expect, it } from 'vitest';
import { enDictionary, ptDictionary } from '@/lib/i18n';
import { postsCalendarStrings as postsCalendarStringsEn } from '@/lib/i18n/locales/en/posts-calendar';
import { postsCalendarStrings as postsCalendarStringsPt } from '@/lib/i18n/locales/pt/posts-calendar';
import { calendarGroupOf, slotDisplayStatus } from '../status';

describe('posts status mapping', () => {
  it('maps expired to its own calendar group', () => {
    expect(calendarGroupOf('expired')).toBe('expired');
    expect(calendarGroupOf('expired')).not.toBe('failed');
  });

  it('maps paused to its own calendar group', () => {
    expect(calendarGroupOf('paused')).toBe('paused');
  });

  it('maps awaiting approval to its own calendar group', () => {
    expect(calendarGroupOf('awaiting_approval')).toBe('awaitingApproval');
    expect(calendarGroupOf('awaiting_approval')).not.toBe('scheduled');
    expect(slotDisplayStatus('awaiting_approval', false)).toBe('awaiting_approval');
    expect(slotDisplayStatus('awaiting_approval', true)).toBe('awaiting_approval');
  });

  it('shows ready and publishing as paused only when the account is inactive', () => {
    expect(slotDisplayStatus('ready', false)).toBe('paused');
    expect(slotDisplayStatus('publishing', false)).toBe('paused');
    expect(slotDisplayStatus('ready', true)).toBe('ready');
    expect(slotDisplayStatus('published', false)).toBe('published');
    expect(slotDisplayStatus('expired', false)).toBe('expired');
    expect(slotDisplayStatus('failed', false)).toBe('failed');
  });



  it('names awaiting approval the same way in Portuguese and English', () => {
    expect(postsCalendarStringsPt.posts.groupAwaitingApproval).toBe(ptDictionary.posts.statusAwaitingApproval);
    expect(postsCalendarStringsPt.posts.groupAwaitingApproval).toBe('Aguardando aprovação');
    expect(postsCalendarStringsPt.posts.calendarLegend).toBe('Legenda do calendário');
    expect(postsCalendarStringsEn.posts.groupAwaitingApproval).toBe(enDictionary.posts.statusAwaitingApproval);
    expect(postsCalendarStringsEn.posts.groupAwaitingApproval).toBe('Awaiting approval');
    expect(postsCalendarStringsEn.posts.calendarLegend).toBe('Calendar legend');
  });
});
