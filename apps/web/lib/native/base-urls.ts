export interface EnvLike {
  readonly [key: string]: string | undefined;
}

const FAKE_FLAG_KEY = 'E2E_FAKE_NETWORKS';
const FAKE_PORT_KEY = 'E2E_FAKE_NETWORKS_PORT';
const NODE_ENV_KEY = 'NODE_ENV';

const FAKE_FLAG_ON = '1';
const PRODUCTION = 'production';
const DEFAULT_FAKE_PORT = '3457';
const FAKE_ORIGIN = 'http://127.0.0.1';

const YOUTUBE_API_BASE = 'https://www.googleapis.com/youtube/v3';
const YOUTUBE_UPLOAD_BASE = 'https://www.googleapis.com/upload/youtube/v3';
const GRAPH_API_HOST = 'https://graph.facebook.com';
const GRAPH_VIDEO_API_HOST = 'https://graph-video.facebook.com';
const FANVUE_API_BASE = 'https://api.fanvue.com';

function read(env: EnvLike, key: string): string | undefined {
  const value = env[key];
  return value === undefined || value === '' ? undefined : value;
}

export function fakeNetworkPort(env: EnvLike = process.env): string | null {
  if (read(env, FAKE_FLAG_KEY) !== FAKE_FLAG_ON) return null;
  if (read(env, NODE_ENV_KEY) === PRODUCTION) return null;
  return read(env, FAKE_PORT_KEY) ?? DEFAULT_FAKE_PORT;
}

export function fakeNativeNetworksEnabled(env: EnvLike = process.env): boolean {
  return fakeNetworkPort(env) !== null;
}

function fakeOrigin(port: string, path: string): string {
  return `${FAKE_ORIGIN}:${port}${path}`;
}

export function youtubeApiBase(env: EnvLike = process.env): string {
  const port = fakeNetworkPort(env);
  return port === null ? YOUTUBE_API_BASE : fakeOrigin(port, '/youtube/v3');
}

export function youtubeUploadBase(env: EnvLike = process.env): string {
  const port = fakeNetworkPort(env);
  return port === null ? YOUTUBE_UPLOAD_BASE : fakeOrigin(port, '/upload/youtube/v3');
}

export function graphApiBase(version: string, env: EnvLike = process.env): string {
  const port = fakeNetworkPort(env);
  return port === null ? `${GRAPH_API_HOST}/${version}` : fakeOrigin(port, `/graph/${version}`);
}

export function graphVideoApiBase(version: string, env: EnvLike = process.env): string {
  const port = fakeNetworkPort(env);
  return port === null ? `${GRAPH_VIDEO_API_HOST}/${version}` : fakeOrigin(port, `/graph-video/${version}`);
}

export function fanvueApiBase(env: EnvLike = process.env): string {
  const port = fakeNetworkPort(env);
  return port === null ? FANVUE_API_BASE : fakeOrigin(port, '/fanvue');
}
