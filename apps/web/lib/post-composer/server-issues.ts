import { SCHEDULE_MAX_AHEAD_DAYS, SCHEDULE_MIN_ADVANCE_HOURS } from '@/lib/schedule-window';
import type { ComposerIssue } from './compose';
import type { ComposerRequestError } from './request';

const SCHEDULE_FIELDS = ['publishing.schedule.publishAt', 'publishing.schedule.timezone'];

const SERVER_FIELD_ISSUES: Record<string, ComposerIssue> = {
  title: { field: 'title', key: 'composer.validationTitle' },
  description: { field: 'description', key: 'composer.validationDescription' },
  caption: { field: 'description', key: 'composer.validationDescription' },
  tags: { field: 'tags', key: 'composer.validationTags' },
  firstComment: { field: 'firstComment', key: 'composer.validationFirstComment' },
  boardId: { field: 'board', key: 'composer.validationBoard' },
};

export function serverIssues(error: ComposerRequestError): ComposerIssue[] {
  if (
    error.code === 'VIDEO_UPLOAD_EXPIRED' ||
    error.code === 'VIDEO_UPLOAD_NOT_FOUND' ||
    error.code === 'VIDEO_UPLOAD_CONSUMED'
  ) {
    return [{ field: 'media', key: 'composer.validationMediaExpired' }];
  }
  const scheduleField =
    error.code === 'SCHEDULE_OUT_OF_RANGE' ||
    (error.field !== null && SCHEDULE_FIELDS.includes(error.field));
  if (scheduleField) {
    return [
      {
        field: 'schedule',
        key: error.field === 'publishing.schedule.timezone' ? 'composer.validationTimezone' : 'composer.validationSchedule',
        vars: { min: SCHEDULE_MIN_ADVANCE_HOURS, max: SCHEDULE_MAX_AHEAD_DAYS },
      },
    ];
  }
  if (error.field !== null && error.field in SERVER_FIELD_ISSUES) {
    return [SERVER_FIELD_ISSUES[error.field]];
  }
  return [];
}
