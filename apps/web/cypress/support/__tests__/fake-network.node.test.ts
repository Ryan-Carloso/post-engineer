import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { startFakeNetwork, type FakeNetworkServer } from '../fake-network/server';
import { failRuleOf } from '../fake-network/tasks';
import { DEFAULT_PUBLISH_AT } from '../fake-network/state';

const VERSION = 'v21.0';
const NEW_PUBLISH_AT = '2031-03-04T10:15:00.000Z';

let server: FakeNetworkServer;

function url(path: string): string {
  return `http://127.0.0.1:${server.port}${path}`;
}

function authorization(): Record<string, string> {
  return { Authorization: 'Bearer fake-token' };
}

async function youtubeVideo(id: string): Promise<{ items: Array<Record<string, unknown>> }> {
  const response = await fetch(url(`/youtube/v3/videos?part=snippet,status&id=${id}`), { headers: authorization() });
  return (await response.json()) as { items: Array<Record<string, unknown>> };
}

beforeEach(async () => {
  server = await startFakeNetwork(0);
});

afterEach(async () => {
  await server.close();
});

describe('the fake network server', () => {
  it('serves a YouTube video the app can list before it updates it', async () => {
    const body = await youtubeVideo('yt-1');
    expect(body.items).toHaveLength(1);
    const video = body.items[0] ?? {};
    expect(video.id).toBe('yt-1');
    expect(video.status).toMatchObject({ privacyStatus: 'private', publishAt: DEFAULT_PUBLISH_AT });
  });

  it('records the YouTube update body and answers with the new video', async () => {
    const payload = {
      id: 'yt-1',
      snippet: { title: 'New title', description: 'New description', categoryId: '28', tags: ['a'] },
      status: { privacyStatus: 'private', publishAt: NEW_PUBLISH_AT },
    };
    const response = await fetch(url('/youtube/v3/videos?part=snippet,status'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authorization() },
      body: JSON.stringify(payload),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: 'yt-1', status: { publishAt: NEW_PUBLISH_AT } });

    const calls = server.calls();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      network: 'youtube',
      method: 'PUT',
      path: '/youtube/v3/videos',
      query: { part: 'snippet,status' },
      body: payload,
      authorization: true,
      faulted: false,
    });
  });

  it('deletes a YouTube video', async () => {
    const response = await fetch(url('/youtube/v3/videos?id=yt-1'), { method: 'DELETE', headers: authorization() });
    expect(response.status).toBe(204);
    expect(server.calls()[0]).toMatchObject({ network: 'youtube', method: 'DELETE', query: { id: 'yt-1' } });
  });

  it('accepts a YouTube thumbnail for a video it already knows', async () => {
    await youtubeVideo('yt-1');

    const response = await fetch(url('/upload/youtube/v3/thumbnails/set?videoId=yt-1'), {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', ...authorization() },
      body: Buffer.from([0xff, 0xd8, 0xff]).toString('binary'),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ kind: 'youtube#thumbnailSetResponse' });
    expect(server.calls()[1]).toMatchObject({ network: 'youtube', method: 'POST', query: { videoId: 'yt-1' } });
  });

  it('answers a thumbnail for an unknown video with 404', async () => {
    const response = await fetch(url('/upload/youtube/v3/thumbnails/set?videoId=nope'), {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', ...authorization() },
      body: Buffer.from([0xff, 0xd8, 0xff]).toString('binary'),
    });

    expect(response.status).toBe(404);
  });

  it('stores the Graph update form and deletes the Graph object', async () => {
    const update = await fetch(url(`/graph/${VERSION}/fb-1`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...authorization() },
      body: new URLSearchParams({ scheduled_publish_time: '1925000000', description: 'New Facebook text' }).toString(),
    });
    expect(update.status).toBe(200);
    expect(await update.json()).toEqual({ success: true });

    const read = await fetch(url(`/graph/${VERSION}/fb-1?fields=is_published`), { headers: authorization() });
    expect(await read.json()).toMatchObject({ description: 'New Facebook text', scheduled_publish_time: 1925000000 });

    const removal = await fetch(url(`/graph/${VERSION}/fb-1`), { method: 'DELETE', headers: authorization() });
    expect(await removal.json()).toEqual({ success: true });

    const calls = server.calls();
    expect(calls.map((call) => call.method)).toEqual(['POST', 'GET', 'DELETE']);
    expect(calls[0]?.body).toEqual({ scheduled_publish_time: '1925000000', description: 'New Facebook text' });
  });

  it('patches and deletes a Fanvue post', async () => {
    const patch = await fetch(url('/fanvue/posts/fanvue-1'), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authorization() },
      body: JSON.stringify({ publishAt: NEW_PUBLISH_AT, text: 'New Fanvue text' }),
    });
    expect(await patch.json()).toMatchObject({ publishAt: NEW_PUBLISH_AT, text: 'New Fanvue text' });

    const removal = await fetch(url('/fanvue/posts/fanvue-1'), { method: 'DELETE', headers: authorization() });
    expect(removal.status).toBe(204);
    expect(server.calls().map((call) => call.network)).toEqual(['fanvue', 'fanvue']);
  });

  it('records an unknown path with an unknown network', async () => {
    const response = await fetch(url('/elsewhere'), { method: 'GET' });
    expect(response.status).toBe(404);
    expect(server.calls()[0]).toMatchObject({ network: 'unknown', method: 'GET', path: '/elsewhere', authorization: false });
  });

  it('refuses the next matching call only once', async () => {
    server.failNext({ network: 'facebook', method: 'delete', status: 500, message: 'Facebook is down' });
    const refused = await fetch(url(`/graph/${VERSION}/fb-1`), { method: 'DELETE', headers: authorization() });
    expect(refused.status).toBe(500);
    expect(await refused.json()).toEqual({ error: { message: 'Facebook is down' } });

    const accepted = await fetch(url(`/graph/${VERSION}/fb-1`), { method: 'DELETE', headers: authorization() });
    expect(accepted.status).toBe(200);

    expect(server.calls().map((call) => call.faulted)).toEqual([true, false]);
  });

  it('answers YouTube and Fanvue refusals in their own error shape', async () => {
    server.failNext({ network: 'youtube', method: 'PUT', status: 403, message: 'quotaExceeded' });
    const youtube = await fetch(url('/youtube/v3/videos?part=snippet,status'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authorization() },
      body: JSON.stringify({ id: 'yt-1' }),
    });
    expect(youtube.status).toBe(403);
    expect(await youtube.json()).toMatchObject({ error: { message: 'quotaExceeded' } });

    server.failNext({ network: 'fanvue', method: 'DELETE', status: 400, message: 'the scheduled post cannot be deleted' });
    const fanvue = await fetch(url('/fanvue/posts/fanvue-1'), { method: 'DELETE', headers: authorization() });
    expect(fanvue.status).toBe(400);
    expect(await fanvue.json()).toEqual({ message: 'the scheduled post cannot be deleted' });
  });

  it('waits for the scripted delay before answering', async () => {
    server.failNext({ network: 'youtube', method: 'DELETE', delayMs: 120 });
    const startedAt = Date.now();
    const response = await fetch(url('/youtube/v3/videos?id=yt-1'), { method: 'DELETE', headers: authorization() });
    expect(response.status).toBe(204);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(100);
    expect(server.calls()[0]).toMatchObject({ method: 'DELETE', faulted: false });
  });

  it('forgets the recorded calls and the stored items on reset', async () => {
    await fetch(url('/youtube/v3/videos?part=snippet,status'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authorization() },
      body: JSON.stringify({ id: 'yt-1', snippet: { title: 'Edited before the reset' } }),
    });
    const before = await youtubeVideo('yt-1');
    expect(before.items[0]?.snippet).toMatchObject({ title: 'Edited before the reset' });

    server.reset();

    expect(server.calls()).toEqual([]);
    const after = await youtubeVideo('yt-1');
    expect(after.items[0]?.snippet).toMatchObject({ title: 'Fake YouTube video yt-1' });
  });

  it('drops a refusal a failed run left queued on reset', async () => {
    server.failNext({ network: 'facebook', method: 'DELETE', status: 500, message: 'Facebook is down' });
    server.reset();

    const response = await fetch(url(`/graph/${VERSION}/fb-1`), { method: 'DELETE', headers: authorization() });
    expect(response.status).toBe(200);
    expect(server.calls()[0]).toMatchObject({ method: 'DELETE', faulted: false });
  });

  it('keeps a scripted refusal until the call it names', async () => {
    server.failNext({ network: 'facebook', method: 'DELETE', status: 500, message: 'Facebook is down' });
    const other = await fetch(url(`/graph/${VERSION}/fb-1`), { method: 'POST', headers: authorization() });
    expect(other.status).toBe(200);

    const refused = await fetch(url(`/graph/${VERSION}/fb-1`), { method: 'DELETE', headers: authorization() });
    expect(refused.status).toBe(500);
  });

  it('rejects a body that is not JSON', async () => {
    const response = await fetch(url('/youtube/v3/videos'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authorization() },
      body: 'not json',
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: 'the fake network received a body that is not JSON' });
  });
});

describe('fakeNetwork:failNext arguments', () => {
  it('accepts a network, a method and optional script fields', () => {
    expect(failRuleOf({ network: 'fanvue', method: 'PATCH', status: 400, message: 'no', delayMs: 10 })).toEqual({
      network: 'fanvue',
      method: 'PATCH',
      status: 400,
      message: 'no',
      delayMs: 10,
    });
  });

  it('rejects an unknown network, a missing method and a bad status', () => {
    expect(() => failRuleOf({ network: 'instagram', method: 'DELETE' })).toThrow(/needs a network/);
    expect(() => failRuleOf({ network: 'youtube' })).toThrow(/needs an HTTP method/);
    expect(() => failRuleOf({ network: 'youtube', method: 'GET', status: -1 })).toThrow(/status must be/);
    expect(() => failRuleOf({ network: 'youtube', method: 'GET', message: '' })).toThrow(/message must be/);
    expect(() => failRuleOf(null)).toThrow(/needs a rule object/);
  });
});
