import { defineStateMachine, type StateMachine } from './state-machine.js';
import { VIDEO_SCRIPT_STATUSES } from './video-scripts-limits.js';

export type VideoScriptStatus = (typeof VIDEO_SCRIPT_STATUSES)[number];

export const VIDEO_SCRIPT_LIFECYCLE: StateMachine<VideoScriptStatus> = defineStateMachine({
  initial: 'draft',
  states: VIDEO_SCRIPT_STATUSES,
  terminals: ['used'],
  transitions: {
    draft: ['approved', 'rejected'],
    approved: ['rejected', 'in_production'],
    in_production: ['approved', 'used'],
    rejected: ['approved'],
    used: [],
  },
});

export const VIDEO_SCRIPT_IN_PRODUCTION: VideoScriptStatus = 'in_production';

export function videoScriptReachableFrom(status: unknown): readonly VideoScriptStatus[] {
  if (typeof status !== 'string') return [];
  if (!(VIDEO_SCRIPT_STATUSES as readonly string[]).includes(status)) return [];
  return VIDEO_SCRIPT_LIFECYCLE.nextStates(status as VideoScriptStatus);
}
