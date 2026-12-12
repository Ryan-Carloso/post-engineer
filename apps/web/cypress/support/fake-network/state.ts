import type { FakeCall, FakeFailRule } from './types';

export const DEFAULT_PUBLISH_AT = '2030-01-01T09:00:00.000Z';

export interface FakeYoutubeVideo {
  id: string;
  snippet: Record<string, unknown>;
  status: Record<string, unknown>;
}

export interface FakeGraphItem {
  id: string;
  description: string;
  scheduledPublishTime: number;
  published: boolean;
}

export interface FakeFanvuePost {
  uuid: string;
  text: string;
  publishAt: string;
  isVisible: boolean;
}

export interface FakeState {
  youtube: Map<string, FakeYoutubeVideo>;
  graph: Map<string, FakeGraphItem>;
  fanvue: Map<string, FakeFanvuePost>;
  calls: FakeCall[];
  failures: FakeFailRule[];
}

export function createFakeState(): FakeState {
  return {
    youtube: new Map(),
    graph: new Map(),
    fanvue: new Map(),
    calls: [],
    failures: [],
  };
}

function defaultVideo(id: string): FakeYoutubeVideo {
  return {
    id,
    snippet: {
      title: `Fake YouTube video ${id}`,
      description: 'The fake YouTube Data API description',
      categoryId: '28',
      tags: ['fake', 'youtube'],
    },
    status: {
      privacyStatus: 'private',
      uploadStatus: 'uploaded',
      publishAt: DEFAULT_PUBLISH_AT,
    },
  };
}

function defaultGraphItem(id: string): FakeGraphItem {
  return {
    id,
    description: 'The fake Graph API description',
    scheduledPublishTime: Math.floor(Date.parse(DEFAULT_PUBLISH_AT) / 1000),
    published: false,
  };
}

function defaultFanvuePost(uuid: string): FakeFanvuePost {
  return {
    uuid,
    text: 'The fake Fanvue post text',
    publishAt: DEFAULT_PUBLISH_AT,
    isVisible: false,
  };
}

export function youtubeVideo(state: FakeState, id: string): FakeYoutubeVideo {
  const stored = state.youtube.get(id);
  if (stored !== undefined) return stored;
  const video = defaultVideo(id);
  state.youtube.set(id, video);
  return video;
}

export function graphItem(state: FakeState, id: string): FakeGraphItem {
  const stored = state.graph.get(id);
  if (stored !== undefined) return stored;
  const item = defaultGraphItem(id);
  state.graph.set(id, item);
  return item;
}

export function fanvuePost(state: FakeState, uuid: string): FakeFanvuePost {
  const stored = state.fanvue.get(uuid);
  if (stored !== undefined) return stored;
  const post = defaultFanvuePost(uuid);
  state.fanvue.set(uuid, post);
  return post;
}

export function recordCall(state: FakeState, call: FakeCall): void {
  state.calls.push(call);
}

export function resetFakeState(state: FakeState): void {
  state.youtube.clear();
  state.graph.clear();
  state.fanvue.clear();
  state.calls = [];
  state.failures = [];
}

export function addFailure(state: FakeState, rule: FakeFailRule): void {
  state.failures.push({ ...rule, method: rule.method.toUpperCase() });
}

export function takeFailure(state: FakeState, network: string, method: string): FakeFailRule | null {
  const index = state.failures.findIndex((rule) => rule.network === network && rule.method === method);
  if (index === -1) return null;
  const [rule] = state.failures.splice(index, 1);
  return rule === undefined ? null : rule;
}
