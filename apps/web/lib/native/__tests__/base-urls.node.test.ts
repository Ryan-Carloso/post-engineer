import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  fanvueApiBase,
  fakeNativeNetworksEnabled,
  fakeNetworkPort,
  graphApiBase,
  graphVideoApiBase,
  youtubeApiBase,
  youtubeUploadBase,
  type EnvLike,
} from '@/lib/native/base-urls';

const VERSION = 'v21.0';
const REAL_GRAPH = 'https://graph.facebook.com/v21.0';
const REAL_GRAPH_VIDEO = 'https://graph-video.facebook.com/v21.0';
const REAL_YOUTUBE = 'https://www.googleapis.com/youtube/v3';
const REAL_YOUTUBE_UPLOAD = 'https://www.googleapis.com/upload/youtube/v3';
const REAL_FANVUE = 'https://api.fanvue.com';
const FAKE = 'http://127.0.0.1:3457';

function env(overrides: Record<string, string | undefined> = {}): EnvLike {
  return { NODE_ENV: 'test', ...overrides };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('native base urls without the E2E flag', () => {
  it('uses the production hosts by default', () => {
    expect(youtubeApiBase({})).toBe(REAL_YOUTUBE);
    expect(youtubeUploadBase({})).toBe(REAL_YOUTUBE_UPLOAD);
    expect(graphApiBase(VERSION, {})).toBe(REAL_GRAPH);
    expect(graphVideoApiBase(VERSION, {})).toBe(REAL_GRAPH_VIDEO);
    expect(fanvueApiBase({})).toBe(REAL_FANVUE);
    expect(fakeNetworkPort({})).toBeNull();
    expect(fakeNativeNetworksEnabled({})).toBe(false);
  });

  it('ignores the override when the flag is not 1', () => {
    for (const flag of [undefined, '0', 'true', 'yes']) {
      const input = env({ E2E_FAKE_NETWORKS: flag, E2E_FAKE_NETWORKS_PORT: '3457' });
      expect(fakeNetworkPort(input)).toBeNull();
      expect(youtubeApiBase(input)).toBe(REAL_YOUTUBE);
      expect(graphApiBase(VERSION, input)).toBe(REAL_GRAPH);
      expect(graphVideoApiBase(VERSION, input)).toBe(REAL_GRAPH_VIDEO);
      expect(fanvueApiBase(input)).toBe(REAL_FANVUE);
    }
  });

  it('ignores the override when NODE_ENV is production', () => {
    const input = env({ NODE_ENV: 'production', E2E_FAKE_NETWORKS: '1', E2E_FAKE_NETWORKS_PORT: '3457' });
    expect(fakeNativeNetworksEnabled(input)).toBe(false);
    expect(youtubeApiBase(input)).toBe(REAL_YOUTUBE);
    expect(graphApiBase(VERSION, input)).toBe(REAL_GRAPH);
    expect(graphVideoApiBase(VERSION, input)).toBe(REAL_GRAPH_VIDEO);
    expect(fanvueApiBase(input)).toBe(REAL_FANVUE);
  });

  it('reads the process environment by default', () => {
    vi.stubEnv('E2E_FAKE_NETWORKS', '1');
    vi.stubEnv('E2E_FAKE_NETWORKS_PORT', '3457');
    vi.stubEnv('NODE_ENV', 'test');
    expect(fakeNativeNetworksEnabled()).toBe(true);
    expect(youtubeApiBase()).toBe(`${FAKE}/youtube/v3`);
  });

  it('refuses the process override when the running app is production', () => {
    vi.stubEnv('E2E_FAKE_NETWORKS', '1');
    vi.stubEnv('E2E_FAKE_NETWORKS_PORT', '3457');
    vi.stubEnv('NODE_ENV', 'production');
    expect(fakeNativeNetworksEnabled()).toBe(false);
    expect(fanvueApiBase()).toBe(REAL_FANVUE);
  });
});

describe('native base urls with the E2E flag', () => {
  it('points the three network APIs at the fake server', () => {
    const input = env({ E2E_FAKE_NETWORKS: '1', E2E_FAKE_NETWORKS_PORT: '3457' });
    expect(fakeNetworkPort(input)).toBe('3457');
    expect(fakeNativeNetworksEnabled(input)).toBe(true);
    expect(youtubeApiBase(input)).toBe(`${FAKE}/youtube/v3`);
    expect(graphApiBase(VERSION, input)).toBe(`${FAKE}/graph/${VERSION}`);
    expect(graphVideoApiBase(VERSION, input)).toBe(`${FAKE}/graph-video/${VERSION}`);
    expect(fanvueApiBase(input)).toBe(`${FAKE}/fanvue`);
    expect(youtubeUploadBase(input)).toBe(`${FAKE}/upload/youtube/v3`);
  });

  it('falls back to the default fake port when none is configured', () => {
    const input = env({ E2E_FAKE_NETWORKS: '1', E2E_FAKE_NETWORKS_PORT: '' });
    expect(fakeNetworkPort(input)).toBe('3457');
    expect(youtubeApiBase(input)).toBe('http://127.0.0.1:3457/youtube/v3');
  });
});
