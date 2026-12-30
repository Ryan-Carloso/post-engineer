import { describe, it, expect } from 'vitest';
import { requireDirectPublishFields } from '../direct-publish-form.js';

const PERSONA_ID = '33333333-3333-4333-8333-333333333333';

describe('requireDirectPublishFields', () => {
  it('requires title + description for youtube and wordpress, tags + privacyStatus only for youtube', () => {
    expect(
      requireDirectPublishFields({
        provider: 'youtube',
        personaId: PERSONA_ID,
        firstComment: 'First!',
        videoPath: 'clip.mp4',
        accountIds: ['chan-1'],
        title: 'T',
        description: 'D',
        tags: ['tech'],
        privacyStatus: 'public',
      }),
    ).toEqual({ title: 'T', description: 'D', tags: ['tech'], privacyStatus: 'public', caption: '', boardId: '', firstComment: 'First!' });
    expect(
      requireDirectPublishFields({
        provider: 'wordpress',
        personaId: PERSONA_ID,
        videoPath: 'clip.mp4',
        accountIds: ['chan-1'],
        title: 'T',
        description: 'D',
      }),
    ).toEqual({ title: 'T', description: 'D', tags: [], privacyStatus: '', caption: '', boardId: '', firstComment: '' });
    expect(() =>
      requireDirectPublishFields({ provider: 'youtube', personaId: PERSONA_ID, firstComment: 'First!', videoPath: 'clip.mp4', accountIds: ['c'], title: 'T', description: 'D' }),
    ).toThrow(/tags is required for youtube/);
  });

  it('fails fast when the wordpress title or description is missing or blank', () => {
    const base = { provider: 'wordpress' as const, personaId: PERSONA_ID, videoPath: 'clip.mp4', accountIds: ['chan-1'] };
    expect(() => requireDirectPublishFields({ ...base, description: 'D' })).toThrow(/title is required for wordpress/);
    expect(() => requireDirectPublishFields({ ...base, title: '   ', description: 'D' })).toThrow(/title is required for wordpress/);
    expect(() => requireDirectPublishFields({ ...base, title: 'T' })).toThrow(/description is required for wordpress/);
    expect(() => requireDirectPublishFields({ ...base, title: 'T', description: '   ' })).toThrow(
      /description is required for wordpress/,
    );
  });

  it('requires a caption for the caption providers', () => {
    expect(() =>
      requireDirectPublishFields({ provider: 'facebook', personaId: PERSONA_ID, firstComment: 'First!', videoPath: 'clip.mp4', accountIds: ['p'] }),
    ).toThrow(/caption is required for facebook/);
    expect(
      requireDirectPublishFields({ provider: 'facebook', personaId: PERSONA_ID, firstComment: 'First!', videoPath: 'clip.mp4', accountIds: ['p'], caption: ' hi ' }),
    ).toEqual({ title: '', description: '', tags: [], privacyStatus: '', caption: 'hi', boardId: '', firstComment: 'First!' });
  });

  it('leaves an omitted pinterest boardId to the server, rejects a blank one and falls back from description to caption', () => {
    const base = { provider: 'pinterest' as const, personaId: PERSONA_ID, videoPath: 'clip.mp4', accountIds: ['user-9'] };
    expect(requireDirectPublishFields({ ...base, caption: 'c' }).boardId).toBe('');
    expect(() => requireDirectPublishFields({ ...base, caption: 'c', boardId: ' ' })).toThrow(/boardId/);
    expect(() => requireDirectPublishFields({ ...base, boardId: 'b1' })).toThrow(
      /description or caption is required for pinterest/,
    );
    expect(requireDirectPublishFields({ ...base, boardId: 'b1', caption: 'pin text' })).toEqual({
      title: '',
      description: 'pin text',
      tags: [],
      privacyStatus: '',
      caption: 'pin text',
      boardId: 'b1',
      firstComment: '',
    });
    expect(
      requireDirectPublishFields({ ...base, boardId: 'b1', title: 'T', description: 'explicit', caption: 'c' }),
    ).toEqual({ title: 'T', description: 'explicit', tags: [], privacyStatus: '', caption: 'c', boardId: 'b1', firstComment: '' });
  });
});

describe('requireDirectPublishFields persona and first comment', () => {
  it('rejects a missing persona and a missing comment on a comment network', () => {
    expect(() =>
      requireDirectPublishFields({
        provider: 'instagram',
        personaId: ' ',
        firstComment: 'First!',
        videoPath: 'clip.mp4',
        accountIds: ['ig-1'],
        caption: 'hi',
      }),
    ).toThrow(/personaId is required/);
    expect(() =>
      requireDirectPublishFields({
        provider: 'instagram',
        personaId: PERSONA_ID,
        videoPath: 'clip.mp4',
        accountIds: ['ig-1'],
        caption: 'hi',
      }),
    ).toThrow(/firstComment is required/);
  });
});

describe('first comment in the direct publish fields', () => {
  const base = { personaId: PERSONA_ID, videoPath: 'clip.mp4', accountIds: ['a-1'], caption: 'hi', title: 'T', description: 'D', tags: ['a'], privacyStatus: 'public' as const, boardId: 'b1' };

  it.each(['youtube', 'instagram', 'bluesky', 'telegram'] as const)('trims the first comment for %s', (provider) => {
    expect(requireDirectPublishFields({ ...base, provider, firstComment: '  Link in bio ' }).firstComment).toBe('Link in bio');
  });

  it('rejects a missing or blank comment only on a comment network', () => {
    expect(() => requireDirectPublishFields({ ...base, provider: 'instagram' })).toThrow(/firstComment is required/);
    expect(() => requireDirectPublishFields({ ...base, provider: 'instagram', firstComment: '   ' })).toThrow(/firstComment is required/);
    expect(requireDirectPublishFields({ ...base, provider: 'pinterest' }).firstComment).toBe('');
  });
});


describe('text-only providers in direct publish fields', () => {
  it('rejects Blogger for a direct file or uploaded video and points at publish_existing', () => {
    const base = { provider: 'blogger' as const, personaId: PERSONA_ID, accountIds: ['blog-1'], title: 'T', description: 'D' };
    expect(() => requireDirectPublishFields({ ...base, videoPath: 'clip.mp4' })).toThrow(
      'blogger publishes text only: use publish_video (action: publish_existing) with mediaKind text, title and description.',
    );
  });
});
