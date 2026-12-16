import { describe, expect, it } from 'vitest';
import { ComposerRequestError } from '@/lib/post-composer/request';
import { serverIssues } from '@/lib/post-composer/server-issues';
import { SCHEDULE_MAX_AHEAD_DAYS, SCHEDULE_MIN_ADVANCE_HOURS } from '@/lib/schedule-window';

function failure(field: string | null, code: string | null): ComposerRequestError {
  return new ComposerRequestError('publish', 400, 'server says no', field, code);
}

describe('serverIssues', () => {
  it('maps every expired-video code to the media issue', () => {
    for (const code of ['VIDEO_UPLOAD_EXPIRED', 'VIDEO_UPLOAD_NOT_FOUND', 'VIDEO_UPLOAD_CONSUMED']) {
      expect(serverIssues(failure(null, code))).toEqual([{ field: 'media', key: 'composer.validationMediaExpired' }]);
    }
  });

  it('maps the out-of-range code to the schedule issue with the window vars', () => {
    expect(serverIssues(failure(null, 'SCHEDULE_OUT_OF_RANGE'))).toEqual([
      {
        field: 'schedule',
        key: 'composer.validationSchedule',
        vars: { min: SCHEDULE_MIN_ADVANCE_HOURS, max: SCHEDULE_MAX_AHEAD_DAYS },
      },
    ]);
  });

  it('maps the timezone field to the timezone issue', () => {
    expect(serverIssues(failure('publishing.schedule.timezone', null))).toEqual([
      {
        field: 'schedule',
        key: 'composer.validationTimezone',
        vars: { min: SCHEDULE_MIN_ADVANCE_HOURS, max: SCHEDULE_MAX_AHEAD_DAYS },
      },
    ]);
  });

  it('maps the publishAt field to the schedule issue', () => {
    expect(serverIssues(failure('publishing.schedule.publishAt', null))).toEqual([
      {
        field: 'schedule',
        key: 'composer.validationSchedule',
        vars: { min: SCHEDULE_MIN_ADVANCE_HOURS, max: SCHEDULE_MAX_AHEAD_DAYS },
      },
    ]);
  });

  it('maps known server fields to their composer issues', () => {
    const cases: Array<[string, string, string]> = [
      ['title', 'title', 'composer.validationTitle'],
      ['description', 'description', 'composer.validationDescription'],
      ['caption', 'description', 'composer.validationDescription'],
      ['tags', 'tags', 'composer.validationTags'],
      ['firstComment', 'firstComment', 'composer.validationFirstComment'],
      ['boardId', 'board', 'composer.validationBoard'],
    ];
    for (const [field, expectedField, key] of cases) {
      expect(serverIssues(failure(field, null))).toEqual([{ field: expectedField, key }]);
    }
  });

  it('returns no issues for unknown fields or missing field and code', () => {
    expect(serverIssues(failure('somethingElse', null))).toEqual([]);
    expect(serverIssues(failure(null, null))).toEqual([]);
    expect(serverIssues(failure(null, 'OTHER_CODE'))).toEqual([]);
  });
});
