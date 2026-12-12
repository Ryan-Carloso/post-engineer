export type FakeNetworkName = 'youtube' | 'facebook' | 'fanvue';

export type FakeCallNetwork = FakeNetworkName | 'unknown';

export interface FakeCall {
  network: FakeCallNetwork;
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
  authorization: boolean;
  faulted: boolean;
}

export interface FakeFailRule {
  network: FakeNetworkName;
  method: string;
  status?: number;
  message?: string;
  delayMs?: number;
}

export interface FakeRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
}

export interface FakeReply {
  status: number;
  body?: unknown;
}
