import { describe, it, expect } from 'vitest';
import {
  NetworkError,
  TimeoutError,
  ValidationError,
  AuthError,
  UploadError,
  YouTubeApiError,
  InstagramApiError,
  surfaceAppErrorMessage,
} from '@/lib/errors';

describe('Error classes', () => {
  it('TimeoutError sets name and timeoutMs', () => {
    const e = new TimeoutError('timeout', 5000);
    expect(e.name).toBe('TimeoutError');
    expect(e.message).toBe('timeout');
    expect(e.timeoutMs).toBe(5000);
  });

  it('ValidationError sets name and optional field', () => {
    const e = new ValidationError('bad', 'title');
    expect(e.name).toBe('ValidationError');
    expect(e.field).toBe('title');

    const e2 = new ValidationError('bad');
    expect(e2.field).toBeUndefined();
  });

  it('AuthError sets name and authType', () => {
    const e = new AuthError('expired', 'token');
    expect(e.name).toBe('AuthError');
    expect(e.authType).toBe('token');
  });

  it('UploadError sets name and uploadStage', () => {
    const e = new UploadError('fail', 'upload');
    expect(e.name).toBe('UploadError');
    expect(e.uploadStage).toBe('upload');
  });

  it('YouTubeApiError sets name, statusCode, youtubeError', () => {
    const inner = new Error('inner');
    const e = new YouTubeApiError('yt fail', 403, inner);
    expect(e.name).toBe('YouTubeApiError');
    expect(e.statusCode).toBe(403);
    expect(e.youtubeError).toBe(inner);
  });

  it('InstagramApiError sets name, statusCode, instagramError', () => {
    const inner = new Error('inner');
    const e = new InstagramApiError('ig fail', 400, inner);
    expect(e.name).toBe('InstagramApiError');
    expect(e.statusCode).toBe(400);
    expect(e.instagramError).toBe(inner);
  });

  it('NetworkError sets name and networkDetails', () => {
    const details = { host: 'api.example.com' };
    const e = new NetworkError('net fail', details);
    expect(e.name).toBe('NetworkError');
    expect(e.networkDetails).toBe(details);
  });
});

describe('surfaceAppErrorMessage', () => {
  it('returns the message of an app error', () => {
    expect(surfaceAppErrorMessage(new Error('boom'), 'fallback')).toBe('boom');
  });

  it('returns the fallback for a transport TypeError', () => {
    expect(surfaceAppErrorMessage(new TypeError('Failed to fetch'), 'fallback')).toBe('fallback');
  });

  it('returns the fallback for an empty message', () => {
    expect(surfaceAppErrorMessage(new Error(''), 'fallback')).toBe('fallback');
  });

  it('returns the fallback for a non-Error throw', () => {
    expect(surfaceAppErrorMessage('oops', 'fallback')).toBe('fallback');
  });
});
