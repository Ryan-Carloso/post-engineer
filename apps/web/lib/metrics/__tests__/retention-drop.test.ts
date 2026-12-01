import { describe, expect, it } from 'vitest';

import {
  RETENTION_DROP_MIN_FRACTION,
  RETENTION_ENDING_START_RATIO,
  RETENTION_OPENING_END_RATIO,
} from '@/lib/contracts/retention-drop';
import { findRetentionDrop, parseIsoDurationSeconds, videoDurationSeconds } from '../retention-drop';

function curve(watch: number[]): Array<{ ratio: number; audienceWatchRatio: number }> {
  return watch.map((audienceWatchRatio, index) => ({ ratio: index / (watch.length - 1), audienceWatchRatio }));
}

function gentle(start: number, steps: number, step: number): number[] {
  return Array.from({ length: steps }, (_, index) => start - index * step);
}

describe('findRetentionDrop', () => {
  it('returns null for a flat curve', () => {
    expect(findRetentionDrop(curve(Array.from({ length: 21 }, () => 0.8)), 60)).toBeNull();
  });

  it('returns null when every step stays under the threshold', () => {
    const watch = gentle(1, 21, RETENTION_DROP_MIN_FRACTION / 2);
    expect(findRetentionDrop(curve(watch), 60)).toBeNull();
  });

  it('returns null for fewer than two points or a curve starting at zero', () => {
    expect(findRetentionDrop([{ ratio: 0, audienceWatchRatio: 1 }], 60)).toBeNull();
    expect(findRetentionDrop([], 60)).toBeNull();
    expect(findRetentionDrop(curve([0, 0, 0]), 60)).toBeNull();
  });

  it('finds an opening drop and names the step where it starts', () => {
    const watch = [1, 0.6, 0.58, 0.56, 0.55, 0.54, 0.53, 0.52, 0.51, 0.5, 0.49, 0.48, 0.47, 0.46, 0.45, 0.44, 0.43, 0.42, 0.41, 0.4, 0.39];
    expect(findRetentionDrop(curve(watch), 40)).toEqual({
      atRatio: 0,
      atSeconds: 0,
      fromWatch: 1,
      toWatch: 0.6,
      phase: 'opening',
    });
  });

  it('finds a middle drop such as a subscribe CTA and converts it to seconds', () => {
    const watch = [1, 0.95, 0.9, 0.85, 0.8, 0.78, 0.76, 0.74, 0.72, 0.3, 0.29, 0.28, 0.27, 0.26, 0.25, 0.24, 0.23, 0.22, 0.21, 0.2, 0.19];
    expect(findRetentionDrop(curve(watch), 50)).toEqual({
      atRatio: 0.4,
      atSeconds: 20,
      fromWatch: 0.72,
      toWatch: 0.3,
      phase: 'middle',
    });
  });

  it('finds an ending drop', () => {
    const watch = [...gentle(1, 20, 0.01), 0.4];
    const drop = findRetentionDrop(curve(watch), 100);
    expect(drop).toMatchObject({ atRatio: 0.95, atSeconds: 95, phase: 'ending' });
    expect(drop?.toWatch).toBe(0.4);
  });

  it('places the phase boundaries on the shared constants', () => {
    const at = (ratio: number) =>
      findRetentionDrop(
        [
          { ratio: 0, audienceWatchRatio: 1 },
          { ratio, audienceWatchRatio: 1 },
          { ratio: ratio + 0.001, audienceWatchRatio: 0.5 },
        ],
        null,
      )?.phase;
    expect(at(RETENTION_OPENING_END_RATIO - 0.01)).toBe('opening');
    expect(at(RETENTION_OPENING_END_RATIO)).toBe('middle');
    expect(at(RETENTION_ENDING_START_RATIO - 0.01)).toBe('middle');
    expect(at(RETENTION_ENDING_START_RATIO)).toBe('ending');
  });

  it('reports a drop exactly at the threshold and none just under it', () => {
    const atThreshold = findRetentionDrop(curve([1, 1 - RETENTION_DROP_MIN_FRACTION, 1 - RETENTION_DROP_MIN_FRACTION]), null);
    expect(atThreshold).not.toBeNull();
    const under = findRetentionDrop(
      curve([1, 1 - RETENTION_DROP_MIN_FRACTION * 0.9, 1 - RETENTION_DROP_MIN_FRACTION * 1.8]),
      null,
    );
    expect(under).toBeNull();
  });

  it('measures a loop curve that starts above 100% against its starting audience', () => {
    const smallLoopStep = curve([1.5, 1.44, 1.38, 1.32, 1.26, 1.2]);
    expect(findRetentionDrop(smallLoopStep, 30)).toBeNull();

    const loopWithLeak = curve([1.5, 1.48, 1.46, 1.44, 1.42, 1.4, 1.38, 1.36, 1.34, 1.32, 0.9, 0.88]);
    expect(findRetentionDrop(loopWithLeak, 33)).toMatchObject({
      atSeconds: 27,
      fromWatch: 1.32,
      toWatch: 0.9,
      phase: 'middle',
    });
  });

  it('sorts unordered points and ignores non-finite values', () => {
    const drop = findRetentionDrop(
      [
        { ratio: 1, audienceWatchRatio: 0.2 },
        { ratio: 0.5, audienceWatchRatio: Number.NaN },
        { ratio: 0, audienceWatchRatio: 1 },
        { ratio: 0.5, audienceWatchRatio: 0.9 },
      ],
      10,
    );
    expect(drop).toEqual({ atRatio: 0.5, atSeconds: 5, fromWatch: 0.9, toWatch: 0.2, phase: 'middle' });
  });

  it('keeps atSeconds null when the duration is unknown', () => {
    const drop = findRetentionDrop(curve([1, 0.5, 0.49]), null);
    expect(drop).toMatchObject({ atRatio: 0, atSeconds: null });
  });
});

describe('parseIsoDurationSeconds', () => {
  it('parses YouTube durations', () => {
    expect(parseIsoDurationSeconds('PT59S')).toBe(59);
    expect(parseIsoDurationSeconds('PT1M5S')).toBe(65);
    expect(parseIsoDurationSeconds('PT2H')).toBe(7200);
    expect(parseIsoDurationSeconds('P1DT1H1M1S')).toBe(90_061);
  });

  it('rejects missing, zero and malformed durations instead of guessing', () => {
    for (const value of [undefined, null, 42, '', 'P', 'PT', 'P0D', 'P1DT', 'PT0S', 'PT1.5S', 'PT-1S', 'pt1m', '1M', 'PT1M5', ' PT5S', 'P1W', 'PT99999999999999999999S']) {
      expect(parseIsoDurationSeconds(value)).toBeNull();
    }
  });
});

describe('videoDurationSeconds', () => {
  it('reads contentDetails.duration from the video resource', () => {
    expect(videoDurationSeconds({ contentDetails: { duration: 'PT45S' } })).toBe(45);
  });

  it('returns null for every malformed resource shape', () => {
    for (const value of [null, 'x', [], {}, { contentDetails: null }, { contentDetails: [] }, { contentDetails: { duration: 30 } }]) {
      expect(videoDurationSeconds(value)).toBeNull();
    }
  });
});
