import { describe, it, expect } from 'vitest';
import { buildDirectPublishForm, requireDirectPublishFields } from '../direct-publish-form.js';

const PERSONA_ID = '33333333-3333-4333-8333-333333333333';
const video = new Blob(['bytes'], { type: 'video/mp4' });

describe('requireDirectPublishFields', () => {
  it('requires title + description for youtube and rumble, tags + privacyStatus only for youtube', () => {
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
        provider: 'rumble',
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

  it('fails fast when the rumble title or description is missing or blank', () => {
    const base = { provider: 'rumble' as const, personaId: PERSONA_ID, videoPath: 'clip.mp4', accountIds: ['chan-1'] };
    expect(() => requireDirectPublishFields({ ...base, description: 'D' })).toThrow(/title is required for rumble/);
    expect(() => requireDirectPublishFields({ ...base, title: '   ', description: 'D' })).toThrow(/title is required for rumble/);
    expect(() => requireDirectPublishFields({ ...base, title: 'T' })).toThrow(/description is required for rumble/);
    expect(() => requireDirectPublishFields({ ...base, title: 'T', description: '   ' })).toThrow(
      /description is required for rumble/,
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

  it('requires a boardId for pinterest and falls back from description to caption', () => {
    const base = { provider: 'pinterest' as const, personaId: PERSONA_ID, videoPath: 'clip.mp4', accountIds: ['user-9'] };
    expect(() => requireDirectPublishFields({ ...base, caption: 'c' })).toThrow(/boardId is required for pinterest/);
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

describe('buildDirectPublishForm', () => {
  it('sends title + description (no caption) to rumbleAccountIds for rumble', () => {
    const fields = requireDirectPublishFields({
      provider: 'rumble',
        personaId: PERSONA_ID,
      videoPath: 'clip.mp4',
      accountIds: ['chan-1', 'chan-2'],
      title: 'T',
      description: 'D',
    });
    const form = buildDirectPublishForm(
      { provider: 'rumble', personaId: PERSONA_ID, videoPath: 'clip.mp4', accountIds: ['chan-1', 'chan-2'], title: 'T', description: 'D' },
      fields,
      video,
      'clip.mp4',
    );
    expect(form.get('provider')).toBe('rumble');
    expect(form.getAll('rumbleAccountIds')).toEqual(['chan-1', 'chan-2']);
    expect(form.get('title')).toBe('T');
    expect(form.get('description')).toBe('D');
    expect(form.get('caption')).toBeNull();
    expect(form.get('video')).toBeInstanceOf(Blob);
  });

  it('sends title, description and boardId to pinterestAccountIds for pinterest', () => {
    const fields = requireDirectPublishFields({
      provider: 'pinterest',
        personaId: PERSONA_ID,
      videoPath: 'clip.mp4',
      accountIds: ['user-9'],
      caption: 'pin text',
      boardId: 'b1',
      firstComment: '',
    });
    const form = buildDirectPublishForm(
      { provider: 'pinterest', personaId: PERSONA_ID, videoPath: 'clip.mp4', accountIds: ['user-9'], caption: 'pin text', boardId: 'b1' },
      fields,
      video,
      'clip.mp4',
    );
    expect(form.get('provider')).toBe('pinterest');
    expect(form.getAll('pinterestAccountIds')).toEqual(['user-9']);
    expect(form.get('caption')).toBe('pin text');
    expect(form.get('description')).toBe('pin text');
    expect(form.get('boardId')).toBe('b1');
    expect(form.get('video')).toBeInstanceOf(Blob);
  });

  it('sends title + description to fanvueAccountIds for fanvue', () => {
    expect(() =>
      requireDirectPublishFields({ provider: 'fanvue', personaId: PERSONA_ID, videoPath: 'clip.mp4', accountIds: ['fan-1'] }),
    ).toThrow(/title is required for fanvue/);
    expect(() =>
      requireDirectPublishFields({
        provider: 'fanvue',
        personaId: PERSONA_ID,
        videoPath: 'clip.mp4',
        accountIds: ['fan-1'],
        title: 'Fan post',
      }),
    ).toThrow(/description is required for fanvue/);
    const fields = requireDirectPublishFields({
      provider: 'fanvue',
        personaId: PERSONA_ID,
      videoPath: 'clip.mp4',
      accountIds: ['fan-1'],
      title: ' Fan post ',
      description: ' hello fanvue ',
    });
    const form = buildDirectPublishForm(
      { provider: 'fanvue', personaId: PERSONA_ID, videoPath: 'clip.mp4', accountIds: ['fan-1'], title: 'Fan post', description: 'hello fanvue' },
      fields,
      video,
      'clip.mp4',
    );
    expect(form.get('provider')).toBe('fanvue');
    expect(form.getAll('fanvueAccountIds')).toEqual(['fan-1']);
    expect(form.get('title')).toBe('Fan post');
    expect(form.get('description')).toBe('hello fanvue');
    expect(form.get('caption')).toBeNull();
    expect(form.get('video')).toBeInstanceOf(Blob);
  });

  it('keeps the youtube tags/privacyStatus shape and the instagram file + caption shape', () => {
    const ytFields = requireDirectPublishFields({
      provider: 'youtube',
        personaId: PERSONA_ID,
        firstComment: 'First!',
      videoPath: 'clip.mp4',
      accountIds: ['c'],
      title: 'T',
      description: 'D',
      tags: ['a', 'b'],
      privacyStatus: 'public',
    });
    const yt = buildDirectPublishForm(
      { provider: 'youtube', personaId: PERSONA_ID, firstComment: 'First!', videoPath: 'clip.mp4', accountIds: ['c'], title: 'T', description: 'D', tags: ['a', 'b'], privacyStatus: 'public' },
      ytFields,
      video,
      'clip.mp4',
    );
    expect(yt.get('tags')).toBe('a,b');
    expect(yt.get('privacyStatus')).toBe('public');
    expect(yt.getAll('accountIds')).toEqual(['c']);

    const igFields = requireDirectPublishFields({
      provider: 'instagram',
        personaId: PERSONA_ID,
        firstComment: 'First!',
      videoPath: 'clip.mp4',
      accountIds: ['ig-1'],
      caption: 'hi',
    });
    const ig = buildDirectPublishForm(
      { provider: 'instagram', personaId: PERSONA_ID, firstComment: 'First!', videoPath: 'clip.mp4', accountIds: ['ig-1'], caption: 'hi' },
      igFields,
      video,
      'clip.mp4',
    );
    expect(ig.get('file')).toBeInstanceOf(Blob);
    expect(ig.get('caption')).toBe('hi');
    expect(ig.getAll('igAccountIds')).toEqual(['ig-1']);
  });

  it('sends the idempotency key as the publish scope key', () => {
    const fields = requireDirectPublishFields({
      provider: 'fanvue',
        personaId: PERSONA_ID,
      videoPath: 'clip.mp4',
      accountIds: ['fan-1'],
      title: 'T',
      description: 'D',
    });
    const form = buildDirectPublishForm(
      {
        provider: 'fanvue',
        personaId: PERSONA_ID,
        videoPath: 'clip.mp4',
        accountIds: ['fan-1'],
        title: 'T',
        description: 'D',
        idempotencyKey: 'retry-1',
      },
      fields,
      video,
      'clip.mp4',
    );
    expect(form.get('publishScopeKey')).toBe('direct:retry-1');
  });

  it('mints a direct scope key when no idempotency key is given', () => {
    const fields = requireDirectPublishFields({
      provider: 'fanvue',
        personaId: PERSONA_ID,
      videoPath: 'clip.mp4',
      accountIds: ['fan-1'],
      title: 'T',
      description: 'D',
    });
    const first = buildDirectPublishForm(
      { provider: 'fanvue', personaId: PERSONA_ID, videoPath: 'clip.mp4', accountIds: ['fan-1'], title: 'T', description: 'D' },
      fields,
      video,
      'clip.mp4',
    );
    const second = buildDirectPublishForm(
      { provider: 'fanvue', personaId: PERSONA_ID, videoPath: 'clip.mp4', accountIds: ['fan-1'], title: 'T', description: 'D' },
      fields,
      video,
      'clip.mp4',
    );
    expect(first.get('publishScopeKey')).toMatch(/^direct:[0-9a-f-]{36}$/);
    expect(second.get('publishScopeKey')).toMatch(/^direct:[0-9a-f-]{36}$/);
    expect(second.get('publishScopeKey')).not.toBe(first.get('publishScopeKey'));
  });
});

describe('first comment in the direct publish form', () => {
  const base = { personaId: PERSONA_ID, videoPath: 'clip.mp4', accountIds: ['a-1'], caption: 'hi', title: 'T', description: 'D' };

  function formFor(provider: 'youtube' | 'instagram' | 'bluesky' | 'telegram' | 'pinterest' | 'rumble', firstComment?: string) {
    const input = {
      ...base,
      provider,
      tags: ['a'],
      privacyStatus: 'public' as const,
      boardId: 'b1',
      ...(firstComment === undefined ? {} : { firstComment }),
    };
    return buildDirectPublishForm(input, requireDirectPublishFields(input), new Blob([new Uint8Array([1])], { type: 'video/mp4' }), 'clip.mp4');
  }

  it.each(['youtube', 'instagram', 'bluesky', 'telegram'] as const)('sends the trimmed first comment to %s', (provider) => {
    expect(formFor(provider, '  Link in bio ').get('firstComment')).toBe('Link in bio');
  });

  it.each(['pinterest', 'rumble'] as const)('leaves it out for %s, which has no comment API', (provider) => {
    expect(formFor(provider, 'Link in bio').has('firstComment')).toBe(false);
  });

  it('rejects a missing or blank comment on a comment network', () => {
    expect(() => formFor('instagram')).toThrow(/firstComment is required/);
    expect(() => formFor('instagram', '   ')).toThrow(/firstComment is required/);
    expect(formFor('pinterest').has('firstComment')).toBe(false);
  });
});
