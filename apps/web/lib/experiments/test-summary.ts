import 'server-only';

import type { ExperimentResult, ExperimentTest } from '@/lib/contracts/experiment-tests';
import { testMemoryText } from '@/lib/experiments/ab-memory';

export function testSummaryMonth(test: ExperimentTest): string {
  return test.createdAt.slice(0, 7);
}

export function renderPersonaTestSummary(test: ExperimentTest, result: ExperimentResult): string {
  return `# ${test.variable} test\n\n${testMemoryText(test, result)}\n`;
}
