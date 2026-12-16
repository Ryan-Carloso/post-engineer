export function promptOperationSchemas({ success, object, str }) {
  const visibility = { type: 'string', enum: ['private', 'public'] };
  const kind = {
    type: 'string',
    enum: ['script', 'video', 'image', 'general'],
    description: 'Work prompt kind: script, video or image prompts, or general. Official and system prompts are general. On create, kind is required in new clients; when an older client omits it, the legacyPromptKind adapter resolves general.',
  };
  const summaryFields = {
    slug: str,
    title: str,
    source: {
      type: 'string',
      enum: ['own', 'community'],
      description: 'own: written by the caller. community: a public prompt written by another user, not verified by post-engineer.',
    },
    visibility: { ...visibility, description: 'Community prompts are public; an own prompt is private until its owner makes it public.' },
    verified: { type: 'boolean', description: 'true when Post Engineer checked the prompt. Only Post Engineer sets it.' },
    kind,
  };
  const summary = object(summaryFields, Object.keys(summaryFields));
  const detailFields = {
    ...summaryFields,
    prompt: str,
    body: { type: 'string', description: 'The stored prompt text as written, the text the edit form loads.' },
    versionId: { type: 'string', format: 'uuid', description: 'The current version of this prompt text. Pass it as promptVersionId when publishing a post from this prompt.' },
    version: { type: 'integer', minimum: 1, description: 'Version number: a new one each time the prompt text changes.' },
  };
  const detail = object(detailFields, Object.keys(detailFields));
  const promptResult = object(
    {
      versionId: { type: 'string', format: 'uuid', nullable: true, description: 'null groups the videos made without a prompt.' },
      slug: { type: 'string', nullable: true },
      title: { type: 'string', nullable: true },
      version: { type: 'integer', nullable: true },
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
    ['versionId', 'slug', 'title', 'version', 'source', 'videos', 'views', 'medianViews', 'lift', 'pValue', 'label', 'direction', 'publishFailures'],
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
  const title = { type: 'string', minLength: 1, maxLength: 120 };
  const text = { type: 'string', minLength: 1, maxLength: 20000 };
  const owned = { 403: 'A persona-scoped API key cannot manage prompts.', 404: 'Unknown prompt, or not yours.' };
  const historyOwned = {
    403: 'A persona-scoped API key cannot manage prompts.',
    404: 'Unknown prompt, not yours, or unknown version (PROMPT_NOT_FOUND, PROMPT_VERSION_NOT_FOUND). The history is owner-only: a public prompt of another user has none to read.',
  };
  const versionId = { type: 'string', format: 'uuid' };
  const versionSummary = object(
    {
      versionId,
      version: { type: 'integer', minimum: 1 },
      title: { ...str, description: 'The title the prompt had when this version was saved.' },
      createdAt: { type: 'string', format: 'date-time' },
      preview: { ...str, description: 'The first 280 characters of the text.' },
      previewTruncated: { type: 'boolean', description: 'true when the text is longer than the preview.' },
      bodyLength: { type: 'integer', minimum: 1, description: 'Length of the full text in characters (code points).' },
      kind,
      current: { type: 'boolean', description: 'true for the version the prompt text is now.' },
    },
    ['versionId', 'version', 'title', 'createdAt', 'preview', 'previewTruncated', 'bodyLength', 'current', 'kind'],
  );
  const versionDetail = object(
    {
      versionId,
      version: { type: 'integer', minimum: 1 },
      title: str,
      createdAt: { type: 'string', format: 'date-time' },
      body: { ...str, description: 'The full text of this version.' },
      kind,
      current: { type: 'boolean' },
    },
    ['versionId', 'version', 'title', 'createdAt', 'body', 'current', 'kind'],
  );
  const taken = 'Another public prompt already uses the derived slug (PROMPT_SLUG_TAKEN).';
  const persona = object(
    {
      id: { type: 'string', format: 'uuid' },
      name: str,
      linked: { type: 'boolean', description: 'true when this persona uses the prompt.' },
    },
    ['id', 'name', 'linked'],
  );
  const personas = success({ personas: { type: 'array', items: persona } });
  const personaIds = {
    type: 'array',
    items: { type: 'string', format: 'uuid' },
    maxItems: 50,
    description: 'The personas that use this prompt. Replaces the current set; an empty list unlinks every persona.',
  };
  return {
    'GET /api/prompts': {
      query: [{ name: 'q', required: false }, { name: 'source', required: false }, { name: 'kind', required: false, enum: ['script', 'video', 'image', 'general'], description: 'Only prompts of this kind.' }],
      response: success({ prompts: { type: 'array', items: summary } }),
    },
    'GET /api/prompts/[slug]': { response: success({ prompt: detail }) },
    'POST /api/prompts': {
      request: { ...object({ title, prompt: text, visibility, kind }, ['title', 'prompt']), additionalProperties: false },
      response: success({ prompt: detail }),
      extraResponses: { ...owned, 409: taken },
    },
    'PATCH /api/prompts/[slug]': {
      request: { ...object({ title, prompt: text, visibility, kind }), additionalProperties: false, minProperties: 1 },
      response: success({ prompt: detail }),
      extraResponses: { ...owned, 409: taken },
    },
    'DELETE /api/prompts/[slug]': { response: success({}), extraResponses: owned },
    'GET /api/prompts/[slug]/versions': {
      query: [{ name: 'limit', required: false }, { name: 'before', required: false }],
      description:
        'Owner-only. Lists the saved texts of your own prompt, newest first. limit is 1 to 50 (default 20). before is a version number from 2 to 999999999: pass nextCursor to read the next page.',
      response: success({
        currentVersion: { type: 'integer', minimum: 1 },
        versions: { type: 'array', items: versionSummary },
        truncated: { type: 'boolean', description: 'true when older versions remain.' },
        nextCursor: { type: 'integer', nullable: true, description: 'Pass it as before to read the next page; null on the last page.' },
      }),
      extraResponses: historyOwned,
    },
    'GET /api/prompts/[slug]/versions/[version]': {
      description: 'Owner-only. Reads one saved text of your own prompt in full.',
      response: success({ version: versionDetail }),
      extraResponses: historyOwned,
    },
    'POST /api/prompts/[slug]/versions/[version]/restore': {
      description:
        'Owner-only. Makes an old version the current text by saving it as a new version; the title stays. Experiment results count the new version separately from the old one. restored is false, and nothing is written, when the text already is the current one.',
      request: {
        ...object({ expectedCurrentVersion: { type: 'integer', minimum: 1, description: 'The currentVersion you read from the list.' } }, ['expectedCurrentVersion']),
        additionalProperties: false,
      },
      response: success({ restored: { type: 'boolean' }, prompt: detail }),
      extraResponses: { ...historyOwned, 409: 'The prompt changed since expectedCurrentVersion (PROMPT_VERSION_CONFLICT). Read the list again.' },
    },
    'GET /api/prompts/[slug]/personas': {
      description: 'Owner-only. Lists every persona of the caller with linked: true when it uses this prompt. A public prompt never exposes this list.',
      response: personas,
      extraResponses: owned,
    },
    'PUT /api/prompts/[slug]/personas': {
      description: 'Owner-only. Replaces the whole set of personas that use this prompt in one call; an empty list unlinks every persona.',
      request: { ...object({ personaIds }, ['personaIds']), additionalProperties: false },
      response: personas,
      extraResponses: { ...owned, 400: 'personaIds must reference your own personas (VALIDATION_FAILED).' },
    },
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
