export function personaPipelineOperationSchemas({ success, object, str, int }) {
  const node = { type: 'object', additionalProperties: true, description: 'A pipeline node: id, type, position and config.' };
  const edge = { type: 'object', additionalProperties: true, description: 'A pipeline edge: id, source, target and kind forward or reject.' };
  const graph = {
    nodes: { type: 'array', items: node },
    edges: { type: 'array', items: edge },
  };
  const item = { type: 'object', additionalProperties: true, description: 'A pipeline item at one node.' };
  const counts = { type: 'object', additionalProperties: object({ ready: int, claimed: int }) };
  return {
    'GET /api/persona/pipeline': {
      description: 'The persona pipeline graph. version is null and the body is the default template until the first save. counts are ready and claimed items at each node.',
      query: [{ name: 'personaId', required: true }],
      response: success({ version: { type: 'integer', nullable: true }, ...graph, counts }),
      extraResponses: { 403: 'This API key cannot access this persona.' },
    },
    'PUT /api/persona/pipeline': {
      description: 'Replace the persona pipeline graph. Invalid graphs (no single start, no schedule, a dangling edge, a forward cycle, or a reject loop without a cap) are refused. Items already in flight keep the version they started on.',
      request: object({ personaId: str, ...graph }, ['personaId', 'nodes', 'edges']),
      response: success({ version: int, ...graph }),
      extraResponses: { 400: 'The graph is invalid.', 403: 'This API key cannot access this persona.', 404: 'Persona not found.' },
    },
    'POST /api/pipeline/items': {
      description: 'Put an item on the start node of the latest pipeline version.',
      request: object({ personaId: str, text: str }, ['personaId']),
      response: success({ item }),
      extraResponses: { 403: 'This API key cannot access this persona.', 404: 'Pipeline not found.' },
    },
    'POST /api/pipeline/claim': {
      description: 'Claim the next ready item at a node, or a claimed item whose lease has ended. item is null when the node has nothing waiting.',
      request: object({ personaId: str, nodeId: str }, ['personaId', 'nodeId']),
      response: success({ item: { ...item, nullable: true } }),
      extraResponses: { 403: 'This API key cannot access this persona.', 409: 'The claim lost a race.' },
    },
    'POST /api/pipeline/submit': {
      description: 'Move a claimed item along its forward edge, or mark it done on a schedule node.',
      request: object({ itemId: str, text: str }, ['itemId', 'text']),
      response: success({ item }),
      extraResponses: { 403: 'This API key cannot access this persona.', 409: 'The item is no longer claimed.' },
    },
    'POST /api/pipeline/reject': {
      description: 'Send a claimed item to the reject target of its human-approval node and keep the comment. Past the loop cap the item fails.',
      request: object({ itemId: str, comment: str }, ['itemId', 'comment']),
      response: success({ item }),
      extraResponses: { 400: 'This node has no reject target.', 403: 'This API key cannot access this persona.', 409: 'The item is no longer claimed.' },
    },
  };
}
