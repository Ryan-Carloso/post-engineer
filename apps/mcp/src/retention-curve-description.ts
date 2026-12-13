import {
  RETENTION_DROP_MIN_FRACTION,
  RETENTION_ENDING_START_RATIO,
  RETENTION_OPENING_END_RATIO,
} from './contracts/retention-drop.js';

const percent = (share: number): number => Math.round(share * 100);

export const RETENTION_CURVE_DESCRIPTION =
  'retention_curve: the YouTube audience retention curve of one post, plus drop: the steepest step of the curve ' +
  '(atRatio = elapsed share of the video where the step starts, atSeconds, fromWatch and toWatch = audience watching before and after, ' +
  `phase opening = first ${percent(RETENTION_OPENING_END_RATIO)}% of the video, ending = last ${percent(1 - RETENTION_ENDING_START_RATIO)}%, middle otherwise), ` +
  `or drop null when no step loses at least ${percent(RETENTION_DROP_MIN_FRACTION)}% of the starting audience. ` +
  'atSeconds is null when YouTube reports no usable duration. Loop curves above 100% are measured against their starting audience. ' +
  'Pass slotId when the post has a YouTube metrics row and the server finds the account and video itself; otherwise pass account and video, where video is the externalId of that row. ' +
  'Look at what is on screen at drop.atSeconds and avoid it in the next posts.';
