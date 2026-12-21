import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/social-accounts', () => ({ getSocialAccountTokens: vi.fn(), updateSocialAccountTokens: vi.fn() }));
const { getProfile } = vi.hoisted(() => ({ getProfile: vi.fn() }));
vi.mock('@/lib/instagram', () => ({
  InstagramService: vi.fn().mockImplementation(function InstagramServiceMock() {
    return { getProfile };
  }),
}));
vi.mock('@/lib/threads', () => ({ fetchThreadsProfile: vi.fn() }));
vi.mock('@/lib/facebook', () => ({ fetchFacebookPageProfile: vi.fn() }));
vi.mock('@/lib/linkedin', () => ({ fetchLinkedInMemberProfile: vi.fn() }));
vi.mock('@/lib/bluesky-profile', () => ({ fetchBlueskyPublicProfile: vi.fn() }));
vi.mock('@/lib/youtube', () => ({ createGoogleOAuth2Client: vi.fn() }));
vi.mock('@/lib/youtube-channel', () => ({ fetchYouTubeChannel: vi.fn() }));
vi.mock('@/lib/pinterest', () => ({ fetchPinterestUserProfile: vi.fn(), refreshPinterestAccessToken: vi.fn() }));
vi.mock('@/lib/fanvue', () => ({ fetchFanvueProfile: vi.fn() }));
vi.mock('@/lib/fanvue-tokens', () => ({ getValidFanvueAccessToken: vi.fn() }));
vi.mock('@/lib/threespeak-hive', () => ({ fetchThreespeakProfile: vi.fn() }));
vi.mock('@/lib/tumblr', () => ({ fetchTumblrBlogInfo: vi.fn() }));

import { PROFILE_SOURCES } from '@/lib/account-profile-sources';
import { getSocialAccountTokens, updateSocialAccountTokens, type SocialAccountRecord } from '@/lib/social-accounts';
import { fetchThreadsProfile } from '@/lib/threads';
import { fetchFacebookPageProfile } from '@/lib/facebook';
import { fetchLinkedInMemberProfile } from '@/lib/linkedin';
import { fetchBlueskyPublicProfile } from '@/lib/bluesky-profile';
import { createGoogleOAuth2Client } from '@/lib/youtube';
import { fetchYouTubeChannel } from '@/lib/youtube-channel';
import { fetchPinterestUserProfile, refreshPinterestAccessToken } from '@/lib/pinterest';
import { fetchFanvueProfile } from '@/lib/fanvue';
import { getValidFanvueAccessToken } from '@/lib/fanvue-tokens';
import { fetchThreespeakProfile } from '@/lib/threespeak-hive';
import { fetchTumblrBlogInfo } from '@/lib/tumblr';
import { ACCOUNT_PROVIDERS, YOUTUBE_PLACEHOLDER_ACCOUNT_ID } from '@/lib/providers/registry';

const supabase = {} as never;

function record(provider: SocialAccountRecord['provider'], providerAccountId: string, metadata: Record<string, unknown> = {}): SocialAccountRecord {
  return {
    id: 'r', userId: 'u1', provider, providerAccountId, accountName: 'stored', accountMetadata: metadata,
    tokenExpiresAt: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', lastUsedAt: null,
    needsReconnect: false,
  };
}

describe('PROFILE_SOURCES', () => {
  beforeEach(() => {
    vi.mocked(getSocialAccountTokens).mockReset();
    vi.mocked(getSocialAccountTokens).mockResolvedValue({ tokens: { access_token: 'tok', refresh_token: 'rt' } } as never);
    vi.mocked(updateSocialAccountTokens).mockReset();
    vi.mocked(fetchPinterestUserProfile).mockReset();
    vi.mocked(refreshPinterestAccessToken).mockReset();
    vi.mocked(fetchFanvueProfile).mockReset();
    vi.mocked(getValidFanvueAccessToken).mockReset();
    vi.mocked(fetchThreespeakProfile).mockReset();
    vi.mocked(fetchTumblrBlogInfo).mockReset();
  });

  it('covers every provider', () => {
    expect(Object.keys(PROFILE_SOURCES).sort()).toEqual([...ACCOUNT_PROVIDERS].sort());
  });

  it('3speak reads the Hive profile name and picture without credentials', async () => {
    vi.mocked(fetchThreespeakProfile).mockResolvedValue({
      displayName: "Check The Fill'ins",
      pictureUrl: 'https://images.3speak.tv/images/avatar.webp',
    });
    const stored = record('3speak', 'checkthefillings');
    expect(PROFILE_SOURCES['3speak'].applies(stored)).toBe(true);
    const fetched = await PROFILE_SOURCES['3speak'].fetch(supabase, 'u1', stored);
    expect(fetchThreespeakProfile).toHaveBeenCalledWith('checkthefillings');
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
    expect(fetched).toEqual({
      accountName: "Check The Fill'ins",
      pictureUrl: 'https://images.3speak.tv/images/avatar.webp',
      metadata: {
        name: "Check The Fill'ins",
        profilePictureUrl: 'https://images.3speak.tv/images/avatar.webp',
      },
    });
    expect(PROFILE_SOURCES['3speak'].pictureKey).toBe('profilePictureUrl');
  });

  it('3speak keeps the stored name when Hive has no profile name or image', async () => {
    vi.mocked(fetchThreespeakProfile).mockResolvedValue({ displayName: null, pictureUrl: null });
    const fetched = await PROFILE_SOURCES['3speak'].fetch(supabase, 'u1', record('3speak', 'alice'));
    expect(fetched).toEqual({
      accountName: null,
      pictureUrl: null,
      metadata: { name: null, profilePictureUrl: null },
    });
  });

  it('instagram reads with the stored token and drops the fallback username', async () => {
    getProfile.mockResolvedValue({ userdId: 'ig', username: 'instagram_user', name: 'N', profilePictureUrl: 'https://p', followersCount: 1, mediaCount: 2 });
    const fetched = await PROFILE_SOURCES.instagram.fetch(supabase, 'u1', record('instagram', 'ig'));
    expect(getSocialAccountTokens).toHaveBeenCalledWith(supabase, 'u1', 'instagram', 'ig');
    expect(getProfile).toHaveBeenCalledWith('tok');
    expect(fetched).toEqual({
      accountName: null,
      pictureUrl: 'https://p',
      metadata: { username: undefined, name: 'N', profilePictureUrl: 'https://p', followersCount: 1, mediaCount: 2 },
    });
    expect(PROFILE_SOURCES.instagram.pictureKey).toBe('profilePictureUrl');
  });

  it('instagram keeps a real username and maps a missing picture to null', async () => {
    getProfile.mockResolvedValue({ userdId: 'ig', username: 'real' });
    const fetched = await PROFILE_SOURCES.instagram.fetch(supabase, 'u1', record('instagram', 'ig'));
    expect(fetched.accountName).toBe('real');
    expect(fetched.pictureUrl).toBeNull();
    expect(fetched.metadata.username).toBe('real');
  });

  it('threads reads username and picture with the stored token', async () => {
    vi.mocked(fetchThreadsProfile).mockResolvedValue({ id: 't', username: 'th', profilePictureUrl: 'https://tp' });
    const fetched = await PROFILE_SOURCES.threads.fetch(supabase, 'u1', record('threads', 't'));
    expect(fetchThreadsProfile).toHaveBeenCalledWith('tok');
    expect(fetched).toEqual({ accountName: 'th', pictureUrl: 'https://tp', metadata: { profilePictureUrl: 'https://tp' } });
  });

  it('facebook reads its Page profile by id with the stored Page token', async () => {
    vi.mocked(fetchFacebookPageProfile).mockResolvedValue({ id: '111', name: 'My Page', category: 'Brand', pictureUrl: 'https://fp', followersCount: 9 });
    const fetched = await PROFILE_SOURCES.facebook.fetch(supabase, 'u1', record('facebook', '111'));
    expect(getSocialAccountTokens).toHaveBeenCalledWith(supabase, 'u1', 'facebook', '111');
    expect(fetchFacebookPageProfile).toHaveBeenCalledWith('111', 'tok');
    expect(fetched).toEqual({
      accountName: 'My Page',
      pictureUrl: 'https://fp',
      metadata: { name: 'My Page', category: 'Brand', profilePictureUrl: 'https://fp', followersCount: 9 },
    });
    expect(PROFILE_SOURCES.facebook.pictureKey).toBe('profilePictureUrl');
  });

  it('facebook drops an unknown follower count instead of storing null', async () => {
    vi.mocked(fetchFacebookPageProfile).mockResolvedValue({ id: '111', name: null, category: null, pictureUrl: null, followersCount: null });
    const fetched = await PROFILE_SOURCES.facebook.fetch(supabase, 'u1', record('facebook', '111'));
    expect(fetched.accountName).toBeNull();
    expect(fetched.metadata.followersCount).toBeUndefined();
  });

  it('youtube reads its own channel by id with the stored credentials', async () => {
    const setCredentials = vi.fn();
    vi.mocked(createGoogleOAuth2Client).mockResolvedValue({ setCredentials } as never);
    vi.mocked(fetchYouTubeChannel).mockResolvedValue({
      id: 'UC1', title: 'Chan', thumbnail: 'https://yt', customUrl: '@c', statistics: null,
    });
    const fetched = await PROFILE_SOURCES.youtube.fetch(supabase, 'u1', record('youtube', 'UC1'));
    expect(setCredentials).toHaveBeenCalledWith({ access_token: 'tok', refresh_token: 'rt' });
    expect(fetchYouTubeChannel).toHaveBeenCalledWith({ setCredentials }, { id: 'UC1' });
    expect(fetched).toEqual({
      accountName: 'Chan',
      pictureUrl: 'https://yt',
      metadata: { thumbnail: 'https://yt', customUrl: '@c', statistics: null },
    });
    expect(PROFILE_SOURCES.youtube.pictureKey).toBe('thumbnail');
  });

  it('youtube throws a coded error when the channel is gone', async () => {
    vi.mocked(createGoogleOAuth2Client).mockResolvedValue({ setCredentials: vi.fn() } as never);
    vi.mocked(fetchYouTubeChannel).mockResolvedValue(null);
    await expect(PROFILE_SOURCES.youtube.fetch(supabase, 'u1', record('youtube', 'UC1'))).rejects.toThrow('YOUTUBE_CHANNEL_NOT_FOUND');
    expect(PROFILE_SOURCES.youtube.applies(record('youtube', 'UC1'))).toBe(true);
  });

  it('youtube rereads a legacy placeholder row through the grant (mine) since it has no channel id', async () => {
    const setCredentials = vi.fn();
    vi.mocked(createGoogleOAuth2Client).mockResolvedValue({ setCredentials } as never);
    vi.mocked(fetchYouTubeChannel).mockResolvedValue({
      id: 'UC9', title: 'Real Channel', thumbnail: 'https://yt9', customUrl: '@real', statistics: null,
    });
    expect(PROFILE_SOURCES.youtube.applies(record('youtube', YOUTUBE_PLACEHOLDER_ACCOUNT_ID))).toBe(true);
    const fetched = await PROFILE_SOURCES.youtube.fetch(supabase, 'u1', record('youtube', YOUTUBE_PLACEHOLDER_ACCOUNT_ID));
    expect(fetchYouTubeChannel).toHaveBeenCalledWith({ setCredentials }, { mine: true });
    expect(fetched.accountName).toBe('Real Channel');
    expect(fetched.pictureUrl).toBe('https://yt9');
    expect(fetched.metadata).toEqual({ thumbnail: 'https://yt9', customUrl: '@real', statistics: null });
  });

  it('bluesky reads the public profile by DID without credentials', async () => {
    vi.mocked(fetchBlueskyPublicProfile).mockResolvedValue({ did: 'did:plc:x', handle: 'h.bsky.social', displayName: 'H', avatar: 'https://cdn.bsky.app/a' });
    const fetched = await PROFILE_SOURCES.bluesky.fetch(supabase, 'u1', record('bluesky', 'did:plc:x'));
    expect(fetchBlueskyPublicProfile).toHaveBeenCalledWith('did:plc:x');
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
    expect(fetched).toEqual({
      accountName: 'h.bsky.social',
      pictureUrl: 'https://cdn.bsky.app/a',
      metadata: { displayName: 'H', avatar: 'https://cdn.bsky.app/a' },
    });
    expect(PROFILE_SOURCES.bluesky.pictureKey).toBe('avatar');
  });

  it('linkedin resyncs only the member row', async () => {
    vi.mocked(fetchLinkedInMemberProfile).mockResolvedValue({ id: 'm', name: 'Me', picture: 'https://media.licdn.com/p' });
    expect(PROFILE_SOURCES.linkedin.applies(record('linkedin', 'm', { kind: 'member' }))).toBe(true);
    expect(PROFILE_SOURCES.linkedin.applies(record('linkedin', 'urn:li:organization:1', { kind: 'organization' }))).toBe(false);
    const fetched = await PROFILE_SOURCES.linkedin.fetch(supabase, 'u1', record('linkedin', 'm', { kind: 'member' }));
    expect(fetchLinkedInMemberProfile).toHaveBeenCalledWith('tok');
    expect(fetched).toEqual({
      accountName: 'Me',
      pictureUrl: 'https://media.licdn.com/p',
      metadata: { name: 'Me', picture: 'https://media.licdn.com/p' },
    });
    expect(PROFILE_SOURCES.linkedin.pictureKey).toBe('picture');
  });

  it('pinterest reads with the stored token when it has not expired', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue({
      tokens: { access_token: 'tok', refresh_token: 'rt', expiry_date: Date.now() + 3_600_000 },
    } as never);
    vi.mocked(fetchPinterestUserProfile).mockResolvedValue({ id: 'pin-1', username: 'maker', profileImage: 'https://i.pinimg.com/p.jpg' });
    const fetched = await PROFILE_SOURCES.pinterest.fetch(supabase, 'u1', record('pinterest', 'pin-1'));
    expect(fetchPinterestUserProfile).toHaveBeenCalledWith('tok');
    expect(refreshPinterestAccessToken).not.toHaveBeenCalled();
    expect(fetched).toEqual({
      accountName: 'maker',
      pictureUrl: 'https://i.pinimg.com/p.jpg',
      metadata: { name: 'maker', profilePictureUrl: 'https://i.pinimg.com/p.jpg' },
    });
    expect(PROFILE_SOURCES.pinterest.pictureKey).toBe('profilePictureUrl');
  });

  it('pinterest refreshes an expired token before reading the profile', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValue({
      tokens: { access_token: 'old', refresh_token: 'rt', expiry_date: Date.now() - 1_000 },
    } as never);
    vi.mocked(refreshPinterestAccessToken).mockResolvedValue({
      access_token: 'new', refresh_token: 'rt2', token_type: 'Bearer', expires_in: 2_592_000,
    });
    vi.mocked(fetchPinterestUserProfile).mockResolvedValue({ id: 'pin-1', username: 'maker', profileImage: 'https://i.pinimg.com/p.jpg' });
    const fetched = await PROFILE_SOURCES.pinterest.fetch(supabase, 'u1', record('pinterest', 'pin-1'));
    expect(refreshPinterestAccessToken).toHaveBeenCalledWith('rt');
    expect(updateSocialAccountTokens).toHaveBeenCalledWith(
      supabase,
      'u1',
      'pinterest',
      'pin-1',
      expect.objectContaining({ access_token: 'new', refresh_token: 'rt2', token_type: 'Bearer' }),
    );
    expect(fetchPinterestUserProfile).toHaveBeenCalledWith('new');
    expect(fetched.accountName).toBe('maker');
  });

  it('fanvue prefers the display name over the username, like connect, and keeps the avatar url', async () => {
    vi.mocked(getValidFanvueAccessToken).mockResolvedValue('tok');
    vi.mocked(fetchFanvueProfile).mockResolvedValue({ uuid: 'u-1', username: 'maker', displayName: 'Maker', email: null, avatarUrl: 'https://media.fanvue.com/a.jpg', isCreator: true, createdAt: null });
    const fetched = await PROFILE_SOURCES.fanvue.fetch(supabase, 'u1', record('fanvue', 'fv-1'));
    expect(getValidFanvueAccessToken).toHaveBeenCalledWith(supabase, 'u1', 'fv-1');
    expect(fetchFanvueProfile).toHaveBeenCalledWith('tok');
    expect(fetched).toEqual({
      accountName: 'Maker',
      pictureUrl: 'https://media.fanvue.com/a.jpg',
      metadata: { name: 'Maker', profilePictureUrl: 'https://media.fanvue.com/a.jpg' },
    });
    expect(PROFILE_SOURCES.fanvue.pictureKey).toBe('profilePictureUrl');
  });

  it('fanvue falls back to the username when the display name is null', async () => {
    vi.mocked(getValidFanvueAccessToken).mockResolvedValue('tok');
    vi.mocked(fetchFanvueProfile).mockResolvedValue({ uuid: 'u-1', username: 'maker', displayName: null, email: null, avatarUrl: null, isCreator: true, createdAt: null });
    const fetched = await PROFILE_SOURCES.fanvue.fetch(supabase, 'u1', record('fanvue', 'fv-1'));
    expect(fetched.accountName).toBe('maker');
    expect(fetched.metadata.name).toBe('maker');
  });

  it('tumblr reads the selected blog with the stored token and prefers the blog title', async () => {
    vi.mocked(fetchTumblrBlogInfo).mockResolvedValue({
      identifier: 'blog-uuid-1',
      uuid: 'blog-uuid-1',
      name: 'alpha',
      title: 'Alpha Blog',
      url: 'https://alpha.tumblr.com',
      avatarUrl: 'https://64.media.tumblr.com/avatar.jpg',
    });
    const stored = record('tumblr', 'blog-uuid-1', { blogIdentifier: 'blog-uuid-1', blogName: 'alpha' });
    expect(PROFILE_SOURCES.tumblr.applies(stored)).toBe(true);
    const fetched = await PROFILE_SOURCES.tumblr.fetch(supabase, 'u1', stored);
    expect(getSocialAccountTokens).toHaveBeenCalledWith(supabase, 'u1', 'tumblr', 'blog-uuid-1');
    expect(fetchTumblrBlogInfo).toHaveBeenCalledWith('blog-uuid-1', 'tok');
    expect(fetched).toEqual({
      accountName: 'Alpha Blog',
      pictureUrl: 'https://64.media.tumblr.com/avatar.jpg',
      metadata: {
        blogIdentifier: 'blog-uuid-1',
        blogName: 'alpha',
        blogTitle: 'Alpha Blog',
        profilePictureUrl: 'https://64.media.tumblr.com/avatar.jpg',
      },
    });
    expect(PROFILE_SOURCES.tumblr.pictureKey).toBe('profilePictureUrl');
  });

  it('tumblr fails fast instead of falling back to the provider account id when metadata is absent', async () => {
    await expect(PROFILE_SOURCES.tumblr.fetch(supabase, 'u1', record('tumblr', 'beta'))).rejects.toThrow(
      'missing its blog identifier',
    );
    expect(fetchTumblrBlogInfo).not.toHaveBeenCalled();
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
  });

  it('tumblr uses the verified blog name when the title is absent and rejects an invalid blog name', async () => {
    vi.mocked(fetchTumblrBlogInfo).mockResolvedValue({
      identifier: 'beta-uuid',
      uuid: 'beta-uuid',
      name: 'beta',
      title: null,
      url: null,
      avatarUrl: null,
    });
    const fetched = await PROFILE_SOURCES.tumblr.fetch(
      supabase,
      'u1',
      record('tumblr', 'beta-uuid', { blogIdentifier: 'beta-uuid' }),
    );
    expect(fetched.accountName).toBe('beta');
    expect(fetched.pictureUrl).toBeNull();
    expect(fetched.metadata).toMatchObject({ blogIdentifier: 'beta-uuid', blogName: 'beta' });

    vi.mocked(fetchTumblrBlogInfo).mockResolvedValueOnce({
      identifier: 'beta-uuid',
      uuid: 'beta-uuid',
      name: 'not a hostname',
      title: null,
      url: null,
      avatarUrl: null,
    });
    await expect(
      PROFILE_SOURCES.tumblr.fetch(supabase, 'u1', record('tumblr', 'beta-uuid', { blogIdentifier: 'beta-uuid' })),
    ).rejects.toThrow('valid blog name');
  });

  it('hashnode never resyncs: connect-time publication metadata stands and fetch preserves it', async () => {
    const metadata = { host: 'blog.example.com', title: 'Blog', avatar: 'https://cdn.example.com/a.png' };
    const stored = record('hashnode', 'pub-1', metadata);
    expect(PROFILE_SOURCES.hashnode.applies(stored)).toBe(false);
    expect(PROFILE_SOURCES.hashnode.pictureKey).toBe('avatar');
    const fetched = await PROFILE_SOURCES.hashnode.fetch(supabase, 'u1', stored);
    expect(fetched.pictureUrl).toBe('https://cdn.example.com/a.png');
    expect(fetched.metadata).toEqual(metadata);
  });

  it('rumble never resyncs: there is no profile API, so the stored channel id stands', async () => {
    expect(PROFILE_SOURCES.rumble.applies(record('rumble', 'chan-1'))).toBe(false);
    await expect(PROFILE_SOURCES.rumble.fetch(supabase, 'u1', record('rumble', 'chan-1'))).rejects.toThrow(
      'RUMBLE_PROFILE_UNAVAILABLE',
    );
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
  });
});
