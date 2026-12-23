import { describe, it, expect } from 'vitest';
import { buildSlotRows } from '../slot-rows';

const SLOT = { slotAtISO: '2026-09-08T09:00:00.000Z', dayIndex: 0, timeIndex: 0 };

describe('buildSlotRows', () => {
  it('builds one pending row per slot with the post fields', () => {
    const rows = buildSlotRows({
      slots: [SLOT],
      title: 'Porto walks',
      description: 'Agent description.',
      scheduleId: 'sched-1',
      userId: 'user-1',
      firstComment: null,
      youtubeTags: undefined,
      youtubePrivacy: undefined,
      thumbnailUploadId: undefined,
      scheduleMode: 'native',
    });
    expect(rows).toEqual([
      {
        schedule_id: 'sched-1',
        user_id: 'user-1',
        slot_at: '2026-09-08T09:00:00.000Z',
        status: 'pending',
        title: 'Porto walks',
        description: 'Agent description.',
        prompt_version_id: null,
        prompt_ref: null,
        first_comment: null,
        youtube_tags: null,
        youtube_privacy: null,
        thumbnail_upload_id: null,
        script_id: null,
        experiment_assignment_id: null,
        schedule_mode: 'native',
      },
    ]);
  });

  it('stores the prompt version on every slot row when one is given', () => {
    const rows = buildSlotRows({
      slots: [SLOT, { ...SLOT, slotAtISO: '2026-09-09T09:00:00.000Z', dayIndex: 1 }],
      title: 'Porto walks',
      description: '',
      scheduleId: 'sched-1',
      userId: 'user-1',
      promptVersionId: '66666666-6666-4666-8666-666666666666',
      firstComment: null,
      youtubeTags: undefined,
      youtubePrivacy: undefined,
      thumbnailUploadId: undefined,
      scheduleMode: 'native',
    });
    expect(rows.map((row) => row.prompt_version_id)).toEqual(['66666666-6666-4666-8666-666666666666', '66666666-6666-4666-8666-666666666666']);
    expect(rows.map((row) => row.prompt_ref)).toEqual(['legacy:66666666-6666-4666-8666-666666666666', 'legacy:66666666-6666-4666-8666-666666666666']);
  });

  it('stores the canonical promptRef on every slot row when one is given', () => {
    const rows = buildSlotRows({
      slots: [SLOT, { ...SLOT, slotAtISO: '2026-09-09T09:00:00.000Z', dayIndex: 1 }],
      title: 'Porto walks',
      description: '',
      scheduleId: 'sched-1',
      userId: 'user-1',
      promptRef: 'local:porto@sha256:0000000000000000000000000000000000000000000000000000000000000000',
      firstComment: null,
      youtubeTags: undefined,
      youtubePrivacy: undefined,
      thumbnailUploadId: undefined,
      scheduleMode: 'native',
    });
    expect(rows.map((row) => row.prompt_ref)).toEqual(['local:porto@sha256:0000000000000000000000000000000000000000000000000000000000000000', 'local:porto@sha256:0000000000000000000000000000000000000000000000000000000000000000']);
  });

  it('stores the first comment on every slot row', () => {
    const rows = buildSlotRows({
      slots: [SLOT, { ...SLOT, slotAtISO: '2026-09-09T09:00:00.000Z', dayIndex: 1 }],
      title: 'Porto walks',
      description: 'd',
      scheduleId: 'sched-1',
      userId: 'user-1',
      firstComment: 'Link in bio',
      youtubeTags: undefined,
      youtubePrivacy: undefined,
      thumbnailUploadId: undefined,
      scheduleMode: 'native',
    });
    expect(rows.map((row) => row.first_comment)).toEqual(['Link in bio', 'Link in bio']);
  });

  it('stores the YouTube tags and privacy the user sent, so an approved post publishes with them', () => {
    const rows = buildSlotRows({
      slots: [SLOT],
      title: 't',
      description: 'd',
      scheduleId: 'sched-1',
      userId: 'user-1',
      firstComment: null,
      youtubeTags: ['porto', 'walks'],
      youtubePrivacy: 'unlisted',
      thumbnailUploadId: undefined,
      scheduleMode: 'native',
    });
    expect(rows[0]).toMatchObject({ youtube_tags: ['porto', 'walks'], youtube_privacy: 'unlisted' });
  });

  it('stores no tags for an empty tag list, so the publisher derives them from the title', () => {
    const rows = buildSlotRows({
      slots: [SLOT],
      title: 't',
      description: 'd',
      scheduleId: 'sched-1',
      userId: 'user-1',
      firstComment: null,
      youtubeTags: [],
      youtubePrivacy: undefined,
      thumbnailUploadId: undefined,
      scheduleMode: 'native',
    });
    expect(rows[0]).toMatchObject({ youtube_tags: null, youtube_privacy: null });
  });

  it('stores the thumbnail upload id on every slot row so the publisher sends it to YouTube', () => {
    const rows = buildSlotRows({
      slots: [SLOT],
      title: 't',
      description: 'd',
      scheduleId: 'sched-1',
      userId: 'user-1',
      firstComment: null,
      youtubeTags: undefined,
      youtubePrivacy: undefined,
      thumbnailUploadId: '33333333-3333-4333-8333-333333333333',
      scheduleMode: 'native',
    });
    expect(rows[0]).toMatchObject({ thumbnail_upload_id: '33333333-3333-4333-8333-333333333333' });
  });

  it('stores the script id on every slot row and null when the post has no script', () => {
    const rows = buildSlotRows({
      slots: [SLOT],
      title: 't',
      description: 'd',
      scheduleId: 'sched-1',
      userId: 'user-1',
      firstComment: null,
      youtubeTags: undefined,
      youtubePrivacy: undefined,
      thumbnailUploadId: undefined,
      scriptId: '44444444-4444-4444-8444-444444444444',
      scheduleMode: 'native',
    });
    expect(rows[0]).toMatchObject({ script_id: '44444444-4444-4444-8444-444444444444' });
    const without = buildSlotRows({
      slots: [SLOT],
      title: 't',
      description: 'd',
      scheduleId: 'sched-1',
      userId: 'user-1',
      firstComment: null,
      youtubeTags: undefined,
      youtubePrivacy: undefined,
      thumbnailUploadId: undefined,
      scheduleMode: 'native',
    });
    expect(without[0]).toMatchObject({ script_id: null });
  });

  it('links the slot row to the experiment assignment it claims', () => {
    const rows = buildSlotRows({
      slots: [SLOT],
      title: 't',
      description: 'd',
      scheduleId: 'sched-1',
      userId: 'user-1',
      firstComment: null,
      youtubeTags: undefined,
      youtubePrivacy: undefined,
      thumbnailUploadId: undefined,
      experimentAssignmentId: '55555555-5555-4555-8555-555555555555',
      scheduleMode: 'native',
    });
    expect(rows[0]).toMatchObject({ experiment_assignment_id: '55555555-5555-4555-8555-555555555555' });
  });

  it('claims the assignment on the first distributed slot only', () => {
    const rows = buildSlotRows({
      slots: [SLOT, { ...SLOT, slotAtISO: '2026-12-21T10:00:00.000Z' }],
      title: 't',
      description: 'd',
      scheduleId: 'sched-1',
      userId: 'user-1',
      firstComment: null,
      youtubeTags: undefined,
      youtubePrivacy: undefined,
      thumbnailUploadId: undefined,
      experimentAssignmentId: '55555555-5555-4555-8555-555555555555',
      scheduleMode: 'native',
    });
    expect(rows.map((row) => row.experiment_assignment_id)).toEqual([
      '55555555-5555-4555-8555-555555555555',
      null,
    ]);
  });
});
