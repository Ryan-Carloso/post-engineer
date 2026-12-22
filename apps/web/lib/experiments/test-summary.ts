import 'server-only';

import type { ExperimentResult, ExperimentTest } from '@/lib/contracts/experiment-tests';
import { testMemoryText } from '@/lib/experiments/ab-memory';

export function testSummaryMonth(test: ExperimentTest): string {
  const month = test.createdAt.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error(`invalid test createdAt: ${test.createdAt}`);
  return month;
}

export function renderPersonaTestSummary(test: ExperimentTest, result: ExperimentResult): string {
  return `# ${test.variable} test\n\n${testMemoryText(test, result)}\n`;
}
