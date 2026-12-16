export function personaPipelineOperationSchemas({ success, object, str, int }) {
  const bool = { type: 'boolean' };
  const node = { type: 'object', additionalProperties: true, description: 'A pipeline node: id, type, position and config. type is one of ideas, script, generate, review, edit, custom, human_approval, schedule; config carries botRole, tool, claimLeaseMinutes, captions and optionally label, instructions and routine.' };
  const edge = { type: 'object', additionalProperties: true, description: 'A pipeline edge: id, source, target and kind forward or reject.' };
  const graph = {
    nodes: { type: 'array', items: node },
    edges: { type: 'array', items: edge },
  };
  const item = { type: 'object', additionalProperties: true, description: 'A pipeline item at one node. output carries text, links and media references on a work item, and { items: payloads } on a parent that fanned out.' };
  const counts = { type: 'object', additionalProperties: object({ ready: int, claimed: int }) };
  const queue = object({ ready: int, claimed: int, oldestReadyAt: { type: 'string', nullable: true } });
  const slug = {
    type: 'string',
    description: "Pipeline slug. Omit for the persona's default pipeline (is_default); default is only the fallback when none is set.",
  };
  const payload = {
    type: 'object',
    additionalProperties: false,
    description: 'One item payload: text, links or media, at least one.',
    properties: {
      text: { type: 'string' },
      links: { type: 'array', items: { type: 'string', format: 'uri' } },
      media: {
        type: 'array',
        items: object({ url: { type: 'string', format: 'uri' }, kind: { type: 'string', enum: ['video', 'image', 'audio'] } }, ['url', 'kind']),
      },
    },
  };
  const pipelineMeta = { pipeline: slug, name: str, isDefault: bool };
  const promptKind = { type: 'string', enum: ['script', 'video', 'image', 'general'] };
  const template = {
    type: 'object',
    nullable: true,
    description: 'The catalog template this graph matches (default, auto or review-first), derived by matchPipelineTemplate and never stored; null for a custom graph. roles projects each claimable node role and its suggested prompt kind.',
    properties: {
      slug: { type: 'string', enum: ['default', 'auto', 'review-first'] },
      name: str,
      roles: {
        type: 'array',
        items: {
          type: 'object',
          properties: { nodeId: str, role: str, suggestedPromptKind: promptKind },
          required: ['nodeId', 'role', 'suggestedPromptKind'],
        },
      },
    },
    required: ['slug', 'name', 'roles'],
  };
  return {
    'GET /api/persona/pipeline': {
      description: 'The pipeline graph of one persona. version is null and the body is the default template until the first save; a slug the persona never saved answers 404. counts are ready and claimed items at each node; queue totals them and carries the oldest ready timestamp.',
      query: [{ name: 'personaId', required: true }, { name: 'pipeline', required: false }],
      response: success({ ...pipelineMeta, version: { type: 'integer', nullable: true }, template, ...graph, counts, queue }),
      extraResponses: { 403: 'This API key cannot access this persona.', 404: 'Pipeline not found.' },
    },
    'PUT /api/persona/pipeline': {
      description: 'Replace one pipeline graph. Invalid graphs (no single start, no schedule, a dangling edge, a forward cycle, a custom step without a label, or a reject loop without a cap) are refused. Items already in flight keep the version they started on. An API key cannot remove or demote a gated default pipeline; only the owner session can.',
      request: object({ personaId: str, ...pipelineMeta, ...graph }, ['personaId', 'nodes', 'edges']),
      response: success({ ...pipelineMeta, version: int, template, ...graph }),
      extraResponses: { 400: 'The graph is invalid.', 403: 'This API key cannot access this persona, or the save would remove the owner gate.', 404: 'Persona not found.' },
    },
    'POST /api/pipeline/items': {
      description: 'Put an item on the start node of the latest version of one pipeline. The deprecated text field still queues one payload of the same name.',
      request: object({ personaId: str, pipeline: slug, item: payload, text: { type: 'string', deprecated: true } }, ['personaId']),
      response: success({ item }),
      extraResponses: { 403: 'This API key cannot access this persona.', 404: 'Pipeline not found.' },
    },
    'POST /api/pipeline/claim': {
      description: 'Claim the next ready item at a node, or a claimed item whose lease has ended. item is null when the node has nothing waiting.',
      request: object({ personaId: str, nodeId: str, pipeline: slug }, ['personaId', 'nodeId']),
      response: success({ item: { ...item, nullable: true } }),
      extraResponses: {
        403: 'This API key cannot access this persona, or the node is a human approval gate that only the owner decides.',
        409: 'The claim lost a race.',
      },
    },
    'POST /api/pipeline/submit': {
      description: 'Move a claimed item along its forward edge, or mark it done on a schedule node. claimToken is the fencing token returned by claim; a stale token is refused. One payload moves the same item; N payloads mark it done and create N children on the next node. The deprecated text field is one payload of the same name and cannot be combined with items.',
      request: object(
        {
          itemId: str,
          claimToken: str,
          items: { type: 'array', minItems: 1, maxItems: 10, items: payload },
          text: { type: 'string', deprecated: true },
        },
        ['itemId', 'claimToken'],
      ),
      response: success({ item }),
      extraResponses: { 403: 'This API key cannot access this persona, or the item waits at a gate only the owner decides.', 409: 'The item is no longer claimed by this token.' },
    },
  };
}
