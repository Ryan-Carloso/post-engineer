import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExperimentArm, ExperimentResult, ExperimentTest } from '@/lib/contracts/experiment-tests';
import { PERSONA_MEMORY_MAX_PER_PERSONA } from '@/lib/contracts/persona-memory';
import { writePersonalityTestSummary } from '@/lib/persona-personality-store';
import { renderPersonaTestSummary, testSummaryMonth } from '@/lib/experiments/test-summary';

export interface TestMemoryLogger {
  error(message: string, error: unknown, metadata?: Record<string, unknown>): unknown;
  warn(message: string, metadata?: Record<string, unknown>): unknown;
}

export type TestMemoryOutcome = 'recorded' | 'already_recorded' | 'memory_full' | 'failed';

export function testMemorySource(testId: string): string {
  return `experiment:${testId}`;
}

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

async function recordedOrFull(supabase: SupabaseClient, userId: string, test: ExperimentTest): Promise<TestMemoryOutcome | null> {
  const existing = await supabase
    .from('persona_memories')
    .select('id')
    .eq('user_id', userId)
    .eq('persona_id', test.personaId)
    .eq('source', testMemorySource(test.id))
    .limit(1);
  if (existing.error) throw new Error(`test memory lookup failed: ${existing.error.message}`);
  if (existing.data.length > 0) return 'already_recorded';
  const counted = await supabase
    .from('persona_memories')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('persona_id', test.personaId);
  if (counted.error) throw new Error(`test memory count failed: ${counted.error.message}`);
  if (counted.count === null) throw new Error('test memory count returned no count');
  return counted.count >= PERSONA_MEMORY_MAX_PER_PERSONA ? 'memory_full' : null;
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
    const skipped = await recordedOrFull(supabase, userId, test);
    if (skipped === 'memory_full') {
      logger.warn('[experiments] persona memory is full; the test result was not recorded', metadata);
      return skipped;
    }
    if (skipped !== null) return skipped;
    try {
      await writePersonalityTestSummary(
        userId,
        test.personaId,
        testSummaryMonth(test),
        test.variable,
        test.id,
        renderPersonaTestSummary(test, result),
      );
    } catch (error) {
      logger.warn('[experiments] writing the test summary to R2 failed', { ...metadata, error: error instanceof Error ? error.message : String(error) });
    }
    const { error } = await supabase.from('persona_memories').insert({
      persona_id: test.personaId,
      user_id: userId,
      kind: 'learning',
      content: testMemoryText(test, result),
      source: testMemorySource(test.id),
      pinned: result.label === 'clear',
    });
    if (error) throw new Error(`test memory insert failed: ${error.message}`);
    return 'recorded';
  } catch (error) {
    logger.error('[experiments] recording the test result in the persona memory failed', error, metadata);
    return 'failed';
  }
}
