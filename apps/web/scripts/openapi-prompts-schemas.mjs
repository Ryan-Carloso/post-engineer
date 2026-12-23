export function promptOperationSchemas({ success, object, str }) {
  const promptResult = object(
    {
      versionId: { type: 'string', nullable: true, description: 'The prompt reference: a canonical official/local promptRef, a legacy:<uuid> reference, or null for the "no prompt" group.' },
      slug: { type: 'string', nullable: true },
      title: { type: 'string', nullable: true },
      version: { type: 'integer', nullable: true },
      hash: { type: 'string', nullable: true, description: 'SHA-256 of the skill directory for content-addressed official/local promptRefs; null for legacy prompt versions and the no-prompt group.' },
      source: { type: 'string', enum: ['official', 'user'], nullable: true },
      videos: { type: 'integer' },
      views: {
        type: 'array',
        items: { type: 'number' },
        description: 'Views of each compared video of this prompt, in the order they were measured.',
      },
      medianViews: { type: 'number', nullable: true },
      lift: { type: 'number', nullable: true, description: 'Median of each video views divided by the median views of the other videos of the same account.' },
      pValue: { type: 'number', nullable: true, description: 'Two-sided sign test of the lifts against 1.' },
      label: { type: 'string', enum: ['insufficient', 'no_signal', 'indicative', 'clear'] },
      direction: { type: 'string', enum: ['above', 'below'], nullable: true },
      publishFailures: {
        type: 'object',
        description: 'Publishes of this prompt version over the same period as the comparison. The same counts appear on every account that used the version. A persona-scoped key counts only its personas. The group with a null versionId is always zero.',
        properties: {
          failed: { type: 'integer', minimum: 0 },
          attempted: { type: 'integer', minimum: 0 },
        },
        required: ['failed', 'attempted'],
      },
    },
    ['versionId', 'slug', 'title', 'version', 'hash', 'source', 'videos', 'views', 'medianViews', 'lift', 'pValue', 'label', 'direction', 'publishFailures'],
  );
  const accountResult = object(
    {
      provider: str,
      accountId: str,
      videos: { type: 'integer' },
      baselineViews: { type: 'number', nullable: true },
      prompts: { type: 'array', items: promptResult },
    },
    ['provider', 'accountId', 'videos', 'baselineViews', 'prompts'],
  );
  return {
    'GET /api/experiments': {
      query: [
        { name: 'window', required: false, enum: ['3d', '7d', '28d'] },
        {
          name: 'personaId',
          required: false,
          format: 'uuid',
          description:
            'Compare only the videos of this persona. A malformed value answers 400. A persona outside the scope of a scoped API key returns no results; the filter never widens that scope.',
        },
      ],
      response: success({
        window: str,
        accounts: { type: 'array', items: accountResult, description: 'One entry per publishing account: prompts are compared only inside one account.' },
        truncated: { type: 'boolean' },
      }),
    },
  };
}
