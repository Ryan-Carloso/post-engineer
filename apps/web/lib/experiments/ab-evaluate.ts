import {
  EXPERIMENT_METRIC_WINDOW,
  type ExperimentArm,
  type ExperimentArmResult,
  type ExperimentMetric,
  type ExperimentResult,
} from '@/lib/contracts/experiment-tests';
import { MIN_COMPARED_VIDEOS, comparisonLabel, median, signTestPValue } from './prompt-comparison';

const ARMS_COMPARED_TO_ACCOUNT = 2;
const HEAD_TO_HEAD_GROUPS = 1;

export interface MeasuredTestPost {
  postId: string;
  arm: ExperimentArm;
  publishedAt: string;
  views: number | null;
  retention: number | null;
}

export interface AccountBaseline {
  views: readonly number[];
  retention: readonly number[];
}

export interface EvaluatedTest {
  metric: ExperimentMetric;
  targetPerVariant: number;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function baselineMedian(values: readonly number[]): number | null {
  if (values.length < MIN_COMPARED_VIDEOS) return null;
  const middle = median([...values]);
  return middle === null || middle <= 0 ? null : middle;
}

function metricValue(metric: ExperimentMetric, post: MeasuredTestPost): number | null {
  return metric === 'retention' ? post.retention : post.views;
}

function armPosts(posts: readonly MeasuredTestPost[], arm: ExperimentArm): MeasuredTestPost[] {
  return posts
    .filter((post) => post.arm === arm)
    .sort((left, right) => left.publishedAt.localeCompare(right.publishedAt) || left.postId.localeCompare(right.postId));
}

function pairedValues(metric: ExperimentMetric, posts: readonly MeasuredTestPost[], target: number): { a: number[]; b: number[] } {
  const aPosts = armPosts(posts, 'a');
  const bPosts = armPosts(posts, 'b');
  const a: number[] = [];
  const b: number[] = [];
  for (let index = 0; index < Math.min(aPosts.length, bPosts.length) && a.length < target; index += 1) {
    const aValue = metricValue(metric, aPosts[index]);
    const bValue = metricValue(metric, bPosts[index]);
    if (aValue === null || !Number.isFinite(aValue) || bValue === null || !Number.isFinite(bValue)) continue;
    a.push(aValue);
    b.push(bValue);
  }
  return { a, b };
}

function direction(lift: number | null): 'above' | 'below' | null {
  if (lift === null || lift === 1) return null;
  return lift > 1 ? 'above' : 'below';
}

function armResult(values: readonly number[], accountMedian: number | null): ExperimentArmResult {
  const ratios = accountMedian === null ? [] : values.map((value) => value / accountMedian);
  const above = ratios.filter((ratio) => ratio > 1).length;
  const below = ratios.filter((ratio) => ratio < 1).length;
  const pValue = ratios.length === 0 ? null : signTestPValue(above, below);
  const middleRatio = median(ratios);
  const lift = middleRatio === null ? null : round(middleRatio, 2);
  const middle = median([...values]);
  return {
    posts: values.length,
    median: middle === null ? null : round(middle, 2),
    lift,
    pValue: pValue === null ? null : round(pValue, 4),
    label: pValue === null ? 'insufficient' : comparisonLabel(above + below, pValue, ARMS_COMPARED_TO_ACCOUNT),
    direction: direction(lift),
  };
}

export function evaluateTest(test: EvaluatedTest, posts: readonly MeasuredTestPost[], baseline: AccountBaseline): ExperimentResult | null {
  const { a, b } = pairedValues(test.metric, posts, test.targetPerVariant);
  if (a.length < test.targetPerVariant || b.length < test.targetPerVariant) return null;
  const aWins = a.filter((value, index) => value > b[index]).length;
  const bWins = b.filter((value, index) => value > a[index]).length;
  const pValue = signTestPValue(aWins, bWins);
  const medianA = median(a);
  const medianB = median(b);
  const accountMedian = baselineMedian(test.metric === 'retention' ? baseline.retention : baseline.views);
  let leader: ExperimentArm | null = null;
  if (aWins !== bWins) leader = aWins > bWins ? 'a' : 'b';
  return {
    metric: test.metric,
    window: EXPERIMENT_METRIC_WINDOW,
    pairs: a.length,
    label: comparisonLabel(aWins + bWins, pValue, HEAD_TO_HEAD_GROUPS),
    leader,
    pValue: round(pValue, 4),
    difference: medianA === null || medianB === null ? null : round(medianB - medianA, 2),
    arms: { a: armResult(a, accountMedian), b: armResult(b, accountMedian) },
  };
}
