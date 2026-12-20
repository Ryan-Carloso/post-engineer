import {
  COMPARISON_LABELS,
  EXPERIMENT_ACCOUNT_ID_MAX_CHARS,
  EXPERIMENT_ARMS,
  EXPERIMENT_HYPOTHESIS_MAX_CHARS,
  EXPERIMENT_METRICS,
  EXPERIMENT_STATUSES,
  EXPERIMENT_STOPPERS,
  EXPERIMENT_TARGET_MAX,
  EXPERIMENT_TARGET_MIN,
  EXPERIMENT_TARGET_RECOMMENDED,
  EXPERIMENT_VARIABLES,
  EXPERIMENT_VARIANT_DESCRIPTION_MAX_CHARS,
  EXPERIMENT_VARIANT_NAME_MAX_CHARS,
} from '../../../shared/contracts/experiment-tests-limits.ts';
import { THUMBNAIL_TAG_KEYS } from '../../../shared/contracts/thumbnail-tags-vocabulary.ts';

const scopeDenied = { 403: 'A persona-scoped API key that does not include this persona.' };
const unbound = 'accountId is not a YouTube publishing account of the persona (VALIDATION_FAILED).';

export function experimentTestOperationSchemas({ success, object, str }) {
  const nullableStr = { ...str, nullable: true };
  const nullableNumber = { type: 'number', nullable: true };
  const label = { type: 'string', enum: [...COMPARISON_LABELS] };
  const variantInput = {
    ...object(
      {
        name: { type: 'string', minLength: 1, maxLength: EXPERIMENT_VARIANT_NAME_MAX_CHARS },
        description: { type: 'string', minLength: 1, maxLength: EXPERIMENT_VARIANT_DESCRIPTION_MAX_CHARS, description: 'What to do for this variant.' },
      },
      ['name', 'description'],
    ),
    additionalProperties: false,
  };
  const variant = object({ name: str, description: str }, ['name', 'description']);
  const thumbnailTag = { type: 'string', enum: [...THUMBNAIL_TAG_KEYS] };
  const arm = object(
    { posts: { type: 'integer' }, median: nullableNumber, lift: nullableNumber, pValue: nullableNumber, label, direction: { type: 'string', enum: ['above', 'below'], nullable: true } },
    ['posts', 'median', 'lift', 'pValue', 'label', 'direction'],
  );
  const result = {
    ...object(
      {
        metric: { type: 'string', enum: [...EXPERIMENT_METRICS] },
        window: str,
        pairs: { type: 'integer' },
        label,
        leader: { type: 'string', enum: [...EXPERIMENT_ARMS], nullable: true },
        pValue: nullableNumber,
        difference: { ...nullableNumber, description: 'Median of variant B minus median of variant A, in 7d views for views_lift and average view percentage for retention.' },
        arms: object({ a: arm, b: arm }, ['a', 'b']),
      },
      ['metric', 'window', 'pairs', 'label', 'leader', 'pValue', 'difference', 'arms'],
    ),
    nullable: true,
    description: 'Set once the test finished: the paired comparison of A and B on the raw 7d metric (the label comes from a sign test over the pairs that are not tied), and each variant lift against the account median (null when the account has fewer than 5 other measured posts).',
  };
  const test = object(
    {
      id: str,
      personaId: str,
      provider: str,
      accountId: str,
      variable: { type: 'string', enum: [...EXPERIMENT_VARIABLES] },
      metric: { type: 'string', enum: [...EXPERIMENT_METRICS] },
      hypothesis: str,
      variantA: variant,
      variantB: variant,
      thumbnailTag: { ...thumbnailTag, nullable: true },
      targetPerVariant: { type: 'integer' },
      status: { type: 'string', enum: [...EXPERIMENT_STATUSES] },
      stoppedBy: { type: 'string', enum: [...EXPERIMENT_STOPPERS], nullable: true },
      queuePosition: { type: 'integer' },
      createdAt: str,
      startedAt: nullableStr,
      endedAt: nullableStr,
      result,
    },
    ['id', 'personaId', 'provider', 'accountId', 'variable', 'metric', 'hypothesis', 'variantA', 'variantB', 'thumbnailTag', 'targetPerVariant', 'status', 'stoppedBy', 'queuePosition', 'createdAt', 'startedAt', 'endedAt', 'result'],
  );
  const assignment = {
    ...object(
      {
        assignmentId: { ...str, description: 'Pass it as experimentAssignmentId when you schedule the post.' },
        experimentId: str,
        variable: { type: 'string', enum: [...EXPERIMENT_VARIABLES] },
        arm: { type: 'string', enum: [...EXPERIMENT_ARMS] },
        armIndex: { type: 'integer' },
        variant,
        thumbnailTag: { ...thumbnailTag, nullable: true },
        expiresAt: str,
      },
      ['assignmentId', 'experimentId', 'variable', 'arm', 'armIndex', 'variant', 'thumbnailTag', 'expiresAt'],
    ),
    nullable: true,
    description: 'null when no test runs for this persona and account or both variants already have their posts: publish without a test.',
  };
  const personaAccount = { personaId: { type: 'string', format: 'uuid' }, accountId: { type: 'string', minLength: 1, maxLength: EXPERIMENT_ACCOUNT_ID_MAX_CHARS, description: 'The YouTube channel id the persona publishes to.' } };
  return {
    'GET /api/experiments/tests': {
      description: 'Lists the A/B tests of a persona, newest first (at most 50): queued, running, finished with their result, and stopped.',
      query: [{ name: 'personaId', required: true, format: 'uuid' }],
      response: success({ tests: { type: 'array', items: test } }),
      extraResponses: scopeDenied,
    },
    'POST /api/experiments/tests': {
      description:
        'Queues an A/B test of one variable on one YouTube publishing account of the persona. It starts at once when no test runs there, otherwise when the running one ends. A hook test is scored on retention, a thumbnail or title test on views lift against the account median, both on the 7d window.',
      request: {
        ...object(
          {
            ...personaAccount,
            variable: { type: 'string', enum: [...EXPERIMENT_VARIABLES] },
            hypothesis: { type: 'string', minLength: 1, maxLength: EXPERIMENT_HYPOTHESIS_MAX_CHARS },
            variantA: variantInput,
            variantB: variantInput,
            targetPerVariant: {
              type: 'integer',
              minimum: EXPERIMENT_TARGET_MIN,
              maximum: EXPERIMENT_TARGET_MAX,
              description: `Posts per variant; ${EXPERIMENT_TARGET_RECOMMENDED} recommended.`,
            },
            thumbnailTag: { ...thumbnailTag, description: 'Thumbnail tests only: the thumbnail tag that differs between the variants.' },
          },
          ['personaId', 'accountId', 'variable', 'hypothesis', 'variantA', 'variantB', 'targetPerVariant'],
        ),
        additionalProperties: false,
      },
      response: success({ test }),
      extraResponses: { 201: 'Test queued.', ...scopeDenied, 400: `Invalid input, or ${unbound}`, 404: 'Persona not found.', 409: 'The test queue of this persona and account is full (EXPERIMENT_QUEUE_FULL).' },
    },
    'POST /api/experiments/tests/next-variant': {
      description:
        'Picks the variant of the next post of the persona on that account. The server alternates the variants so both stay balanced and holds the assignment for 48 hours; make the post as the variant says and schedule it with experimentAssignmentId.',
      request: { ...object(personaAccount, ['personaId', 'accountId']), additionalProperties: false },
      response: success({ assignment }),
      extraResponses: { ...scopeDenied, 400: `Invalid input, or ${unbound}`, 404: 'Persona not found.' },
    },
    'POST /api/experiments/tests/[id]/stop': {
      description: 'Stops a queued or running test; the next queued test of that persona and account starts. A browser session stops it as the owner, an API key or OAuth caller as the agent.',
      response: success({ test }),
      extraResponses: { 404: 'No such test, or a persona-scoped API key whose scope does not hold the test persona.', 409: 'The test already ended (EXPERIMENT_ENDED).' },
    },
  };
}
