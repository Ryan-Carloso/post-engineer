import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExperimentArm, ExperimentResult, ExperimentTest } from '@/lib/contracts/experiment-tests';
import { appendPersonaLearning, writePersonalityTestSummary } from '@/lib/persona-personality-store';
import { renderPersonaTestSummary, testSummaryMonth } from '@/lib/experiments/test-summary';

export interface TestMemoryLogger {
  error(message: string, error: unknown, metadata?: Record<string, unknown>): unknown;
  warn(message: string, metadata?: Record<string, unknown>): unknown;
}

export type TestMemoryOutcome = 'recorded' | 'already_recorded' | 'learnings_full' | 'failed';

function shown(value: number | null): string {
  return value === null ? 'n/a' : String(value);
}

function armLabel(test: ExperimentTest, arm: ExperimentArm): string {
  const variant = arm === 'a' ? test.variantA : test.variantB;
  return `${arm.toUpperCase()} "${variant.name}"`;
}

function verdict(test: ExperimentTest, result: ExperimentResult): string {
  const stats = `difference B-A ${shown(result.difference)} over ${result.pairs} pairs (p=${shown(result.pValue)})`;
  const leader = result.leader === null ? 'no variant' : armLabel(test, result.leader);
  if (result.label === 'clear') return `Clear winner: ${leader}, ${stats}.`;
  if (result.label === 'indicative') return `Hint only (pista), not proven: ${leader} leads, ${stats}. Retest before relying on it.`;
  if (result.label === 'no_signal') return `No signal: ${stats}. Do not repeat this same test.`;
  return `Insufficient data: ${stats}. Do not read a winner into it.`;
}

export function testMemoryText(test: ExperimentTest, result: ExperimentResult): string {
  const arms = (['a', 'b'] as const)
    .map((arm) => `${armLabel(test, arm)}: ${result.arms[arm].posts} posts, median ${shown(result.arms[arm].median)}.`)
    .join(' ');
  return [
    `A/B test ${test.id} finished (${test.variable}, metric ${result.metric}, ${result.window} window): ${result.label}.`,
    `Hypothesis: ${test.hypothesis}`,
    arms,
    verdict(test, result),
  ].join('\n');
}

export async function rememberTestResult(
  supabase: SupabaseClient,
  userId: string,
  test: ExperimentTest,
  result: ExperimentResult,
  logger: TestMemoryLogger,
): Promise<TestMemoryOutcome> {
  const metadata = { userId, personaId: test.personaId, experimentId: test.id };
  try {
    await writePersonalityTestSummary(
      userId,
      test.personaId,
      testSummaryMonth(test),
      test.variable,
      test.id,
      renderPersonaTestSummary(test, result),
    ).catch((error: unknown) => {
      logger.warn('[experiments] writing the test summary to R2 failed', { ...metadata, error: error instanceof Error ? error.message : String(error) });
    });
    const outcome = await appendPersonaLearning({
      supabase,
      userId,
      personaId: test.personaId,
      content: testMemoryText(test, result),
      pinned: result.label === 'clear',
      dedupeKey: `A/B test ${test.id}`,
      reason: `A/B test ${test.id} learning`,
    });
    if (outcome.kind === 'learnings_full') {
      logger.warn('[experiments] learnings: at cap; the test result was not recorded', metadata);
      return outcome.kind;
    }
    if (outcome.kind === 'already_recorded') return outcome.kind;
    if (outcome.kind === 'persona_not_found') {
      logger.warn('[experiments] the persona of the test was not found; the learning was not recorded', metadata);
      return 'failed';
    }
    return 'recorded';
  } catch (error) {
    logger.error('[experiments] recording the test result in the persona learnings failed', error, metadata);
    return 'failed';
  }
}
