import { describe, expect, it } from 'vitest';
import { enDictionary, ptDictionary } from '@/lib/i18n';
import { calendarGroupOf, statusKey } from '../status';

describe('posts status mapping', () => {
  it.each([
    ['published', 'published'],
    ['failed', 'failed'],
    ['expired', 'failed'],
    ['ready', 'scheduled'],
    ['pending', 'scheduled'],
    ['generating', 'scheduled'],
    ['publishing', 'scheduled'],
    ['awaiting_approval', 'scheduled'],
  ] as const)('shows %s as %s', (status, group) => {
    expect(calendarGroupOf(status)).toBe(group);
  });

  it('keeps cancelled with its own label', () => {
    expect(statusKey('cancelled')).toBe('posts.statusCancelled');
  });

  it('names the three states in Portuguese and English', () => {
    const { groupScheduled, groupPublished, groupFailed } = ptDictionary.posts;
    expect([groupScheduled, groupPublished, groupFailed]).toEqual(['Agendado', 'Sucesso', 'Falhou']);
    expect([enDictionary.posts.groupScheduled, enDictionary.posts.groupPublished, enDictionary.posts.groupFailed]).toEqual(['Scheduled', 'Success', 'Failed']);
  });
});
