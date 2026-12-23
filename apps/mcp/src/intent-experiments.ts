import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, movedTo, registerActionTool } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import { listExperimentTests, nextExperimentVariant, queueExperimentTest, stopExperimentTest } from './client-experiment-tests.js';
import {
  EXPERIMENT_HYPOTHESIS_MAX_CHARS,
  EXPERIMENT_PROVIDER,
  EXPERIMENT_TARGET_MAX,
  EXPERIMENT_TARGET_MIN,
  EXPERIMENT_TARGET_RECOMMENDED,
  EXPERIMENT_VARIABLES,
  EXPERIMENT_VARIANT_DESCRIPTION_MAX_CHARS,
  EXPERIMENT_VARIANT_NAME_MAX_CHARS,
  type ExperimentVariable,
} from './contracts/experiment-tests.js';
import { THUMBNAIL_TAG_KEYS } from './contracts/thumbnail-tags.js';
import { personaRefShape, resolveAccountRef, withOptionalPersona, withPersona } from './refs.js';
import { DESTRUCTIVE_LOCAL, READ_ONLY_LOCAL, titled } from './tool-annotations.js';
import { PromptComparisonShape, handlePromptComparison } from './tools-experiments.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

const ACCOUNT = z.string().min(1, 'account is required').describe('The persona\'s YouTube publishing account, by name or id.');
const VARIANT = z.strictObject({
  name: z.string().trim().min(1).max(EXPERIMENT_VARIANT_NAME_MAX_CHARS),
  description: z.string().trim().min(1).max(EXPERIMENT_VARIANT_DESCRIPTION_MAX_CHARS),
});

const READ_SPECS = {
  results: PromptComparisonShape,
  tests: personaRefShape({}),
};

const WRITE_SPECS = {
  queue: personaRefShape({
    account: ACCOUNT,
    variable: z.enum(EXPERIMENT_VARIABLES).describe('The one thing that differs: hook (scored on retention), thumbnail or title (views lift).'),
    hypothesis: z.string().trim().min(1).max(EXPERIMENT_HYPOTHESIS_MAX_CHARS).describe('What you expect and why.'),
    variants: z.array(VARIANT).length(2).describe('A then B: name and what to do, e.g. Red X / thumbnail with a red X.'),
    targetPerVariant: z
      .number()
      .int()
      .min(EXPERIMENT_TARGET_MIN)
      .max(EXPERIMENT_TARGET_MAX)
      .describe(`Posts per variant, ${EXPERIMENT_TARGET_MIN}-${EXPERIMENT_TARGET_MAX}; ${EXPERIMENT_TARGET_RECOMMENDED} recommended.`),
    thumbnailTag: z.enum(THUMBNAIL_TAG_KEYS).optional().describe('thumbnail tests: the tag that differs.'),
  }),
  next_variant: personaRefShape({ account: ACCOUNT }),
  stop: { id: z.string().min(1, 'id is required').describe('The test id from experiments (action: tests).') },
};

interface QueueArgs {
  personaId: string;
  account: string;
  variable: ExperimentVariable;
  hypothesis: string;
  variants: Array<{ name: string; description: string }>;
  targetPerVariant: number;
  thumbnailTag?: (typeof THUMBNAIL_TAG_KEYS)[number];
}

async function withAccount<TArgs extends { account: string }>(
  client: PostEngineerClient,
  args: TArgs,
  run: (accountId: string) => Promise<McpToolResponse>,
): Promise<McpToolResponse> {
  const outcome = await resolveAccountRef(client, args.account, EXPERIMENT_PROVIDER);
  if (outcome.kind === 'response') return outcome.response;
  return run(outcome.value.id);
}

export function registerExperimentTools(server: McpServer, client: PostEngineerClient): void {
  registerActionTool(
    server,
    'experiments',
    actionDescription(
      'Compare prompts, read-only. Posts scheduled with a promptRef (skill metadata: official:<slug>@sha256:<64hex> or local:<slug>@sha256:<64hex>, or legacy promptVersionId UUID) record that prompt version. results: per publishing account (never across accounts), each prompt version with its post count, median views, lift (views divided by the median of the account\'s other posts; above 1 beats the account) and a sign-test label: insufficient (fewer than 5 posts), no_signal, indicative or clear. Posts made without a prompt form the "no prompt" group. The clear and indicative thresholds are corrected for the number of prompts compared: they are divided by the number of groups of the account with at least 5 posts (the "no prompt" group included). Never call a prompt the winner unless the label is clear. To compare prompts fairly, rotate them round-robin on the same account, swap their posting times, and schedule at least 10 posts per prompt: 5 posts only lift a prompt out of insufficient, and even a unanimous lead needs 6 posts to be clear with one group and 8 with five. Each result also lists views (one number per video) and publishFailures (failed and attempted publishes of that prompt version over the same period). tests: a persona\'s A/B tests, newest first, with the result once finished.',
      READ_SPECS,
    ),
    READ_SPECS,
    titled(READ_ONLY_LOCAL, 'Compare prompts and tests'),
    {
      results: (args) => withOptionalPersona(client, args, (resolved) => handlePromptComparison(client, resolved)),
      tests: (args) =>
        withPersona(client, args, (resolved) =>
          handleLibraryCall('experiments', 'tests', () => listExperimentTests(client, resolved.personaId)),
        ),
    },
    { movedActions: movedTo('experiments_write', WRITE_SPECS) },
  );

  registerActionTool(
    server,
    'experiments_write',
    actionDescription(
      'A/B tests of a persona on YouTube, the only way its personality changes. One runs per persona and account; it ends once each variant has targetPerVariant posts measured at 7d (a post unmeasured 10 days after publishing is replaced). queue: add a test (runs after the current one). next_variant: the server picks the next post\'s variant (null: none needed); follow it and pass assignmentId as experimentAssignmentId to publish_video (action: publish_existing). stop: end a test.',
      WRITE_SPECS,
    ),
    WRITE_SPECS,
    titled(DESTRUCTIVE_LOCAL, 'Run A/B tests'),
    {
      queue: (args) =>
        withPersona(client, args, (resolved: QueueArgs) =>
          withAccount(client, resolved, (accountId) => {
            const { account: _ref, variants, ...test } = resolved;
            const [variantA, variantB] = variants;
            return handleLibraryCall('experiments_write', 'queue', () => queueExperimentTest(client, { ...test, variantA, variantB, accountId }));
          }),
        ),
      next_variant: (args) =>
        withPersona(client, args, (resolved: { personaId: string; account: string }) =>
          withAccount(client, resolved, (accountId) =>
            handleLibraryCall('experiments_write', 'next_variant', () =>
              nextExperimentVariant(client, { personaId: resolved.personaId, accountId }),
            ),
          ),
        ),
      stop: (args: { id: string }): Promise<McpToolResponse> =>
        handleLibraryCall('experiments_write', 'stop', () => stopExperimentTest(client, args.id)),
    },
    { movedActions: movedTo('experiments', READ_SPECS) },
  );
}
