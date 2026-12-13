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
  return {
    'GET /api/persona/pipeline': {
      description: 'The pipeline graph of one persona. version is null and the body is the default template until the first save; a slug the persona never saved answers 404. counts are ready and claimed items at each node.',
      query: [{ name: 'personaId', required: true }, { name: 'pipeline', required: false }],
      response: success({ ...pipelineMeta, version: { type: 'integer', nullable: true }, ...graph, counts }),
      extraResponses: { 403: 'This API key cannot access this persona.', 404: 'Pipeline not found.' },
    },
    'PUT /api/persona/pipeline': {
      description: 'Replace one pipeline graph. Invalid graphs (no single start, no schedule, a dangling edge, a forward cycle, a custom step without a label, or a reject loop without a cap) are refused. Items already in flight keep the version they started on.',
      request: object({ personaId: str, ...pipelineMeta, ...graph }, ['personaId', 'nodes', 'edges']),
      response: success({ ...pipelineMeta, version: int, ...graph }),
      extraResponses: { 400: 'The graph is invalid.', 403: 'This API key cannot access this persona.', 404: 'Persona not found.' },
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
      description: 'Move a claimed item along its forward edge, or mark it done on a schedule node. One payload moves the same item; N payloads mark it done and create N children on the next node. The deprecated text field is one payload of the same name and cannot be combined with items.',
      request: object(
        {
          itemId: str,
          items: { type: 'array', minItems: 1, maxItems: 10, items: payload },
          text: { type: 'string', deprecated: true },
        },
        ['itemId'],
      ),
      response: success({ item }),
      extraResponses: { 403: 'This API key cannot access this persona.', 409: 'The item is no longer claimed.' },
    },
    'POST /api/pipeline/reject': {
      description: 'Send a claimed item to the reject target of its human-approval node and keep the comment. Past the loop cap the item fails.',
      request: object({ itemId: str, comment: str }, ['itemId', 'comment']),
      response: success({ item }),
      extraResponses: { 400: 'This node has no reject target.', 403: 'This API key cannot access this persona.', 409: 'The item is no longer claimed.' },
    },
    'POST /api/pipeline/decide': {
      description: 'Answer the human_approval node an item is parked at. approve moves the item to the next node; reject sends it back through the reject edge and keeps the comment, or fails the item when the node has no reject edge.',
      request: object({ itemId: str, decision: { type: 'string', enum: ['approve', 'reject'] }, comment: str }, ['itemId', 'decision']),
      response: success({ item }),
      extraResponses: {
        400: 'The item is not parked at a gate, or it has no next node.',
        401: 'Sign in on the site: the owner decides a gate, an API key cannot.',
        409: 'The item is no longer claimed.',
      },
    },
  };
}
