const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const PATH = `/personas/${PERSONA_ID}/identidade`;

function pipelineGraph() {
  const config = (botRole: string, extra: Record<string, unknown> = {}) => ({
    botRole,
    tool: '',
    claimLeaseMinutes: 15,
    captions: false,
    ...extra,
  });
  const daily = (at: string) => ({ routine: { kind: 'daily', at } });
  return {
    nodes: [
      { id: 'ideas', type: 'ideas', position: { x: 0, y: 40 }, config: config('Ideator', { instructions: '10 ganchos por dia · “5 ganchos de sono” · drive.google.com/…/ideias', ...daily('09:00') }) },
      { id: 'approve-idea', type: 'human_approval', position: { x: 460, y: 40 }, config: config('Human') },
      { id: 'generate', type: 'generate', position: { x: 920, y: 40 }, config: config('Generator', { instructions: 'corta · legenda · exporta · drive.google.com/…/v2.mp4', routine: { kind: 'queue' } }) },
      { id: 'edit', type: 'edit', position: { x: 920, y: 310 }, config: config('Editor', { captions: true, instructions: '2 rascunhos · 1 reescrito · “Rotina de sono em 3 passos”' }) },
      { id: 'approve-cut', type: 'human_approval', position: { x: 460, y: 310 }, config: config('Human', { rejectTargetId: 'edit', maxLoops: 3 }) },
      { id: 'schedule', type: 'schedule', position: { x: 0, y: 310 }, config: config('Publisher', { instructions: 'agenda · legenda · YouTube · buffer.com/…/fila', ...daily('18:00') }) },
    ],
    edges: [
      { id: 'ideas-approve-idea', source: 'ideas', target: 'approve-idea', kind: 'forward' },
      { id: 'approve-idea-generate', source: 'approve-idea', target: 'generate', kind: 'forward' },
      { id: 'generate-edit', source: 'generate', target: 'edit', kind: 'forward' },
      { id: 'edit-approve-cut', source: 'edit', target: 'approve-cut', kind: 'forward' },
      { id: 'approve-cut-schedule', source: 'approve-cut', target: 'schedule', kind: 'forward' },
      { id: 'approve-cut-edit-reject', source: 'approve-cut', target: 'edit', kind: 'reject' },
    ],
  };
}

function visible(selector: string) {
  return cy.get(selector).filter(':visible');
}

const EMPTY_ACCOUNTS = {
  youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [], facebook: [],
  pinterest: [], '3speak': [], rumble: [], fanvue: [], telegram: [],
};

function mockPersona(options: { failSave: boolean }): void {
  const graph = pipelineGraph();
  cy.intercept('GET', '/api/persona/list', {
    statusCode: 200,
    body: {
      authenticated: true,
      personas: [{ id: PERSONA_ID, name: 'Ana Pipeline', createdAt: new Date().toISOString(), avatarUrl: '/caracter-samples/file-3.png' }],
    },
  });
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: { authenticated: true, accounts: [], message: 'ok' },
  });
  cy.intercept('GET', '/api/persona/publishing-accounts*', { statusCode: 200, body: { success: true, defaults: EMPTY_ACCOUNTS } });
  cy.intercept('GET', '/api/persona/identity-card*', { statusCode: 200, body: { success: true, identityCard: null } });
  cy.intercept('GET', '/api/persona/bible*', { statusCode: 200, body: { success: true, bible: null, bibleUpdatedAt: null } });
  cy.intercept('GET', '/api/persona/pipeline*', {
    statusCode: 200,
    body: {
      success: true,
      pipeline: 'default',
      name: 'Pipeline',
      isDefault: true,
      version: null,
      nodes: graph.nodes,
      edges: graph.edges,
      counts: {
        ideas: { ready: 10, claimed: 0 },
        'approve-idea': { ready: 3, claimed: 0 },
        generate: { ready: 2, claimed: 0 },
        edit: { ready: 3, claimed: 0 },
        'approve-cut': { ready: 1, claimed: 0 },
        schedule: { ready: 1, claimed: 0 },
      },
      queue: { ready: 0, claimed: 0, oldestReadyAt: null },
    },
  }).as('getPipeline');
  const gateItem = (id: string, nodeId: string, text: string, rejected = false) => ({
    id,
    personaId: PERSONA_ID,
    pipelineId: 'pipeline',
    pipelineSlug: 'default',
    parentItemId: null,
    pipelineVersion: 1,
    nodeId,
    status: 'ready',
    claimExpiresAt: null,
    claimToken: null,
    loopCount: 0,
    rejectComments: rejected ? ['genérico demais'] : [],
    output: { text },
    createdAt: new Date().toISOString(),
    nodeLabel: null,
    overdue: false,
  });
  cy.intercept('GET', '/api/pipeline/items?gate=1', {
    statusCode: 200,
    body: {
      success: true,
      items: [
        gateItem('gate-idea-1', 'approve-idea', 'Rotina de sono em 3 passos'),
        gateItem('gate-idea-2', 'approve-idea', 'Café da manhã proteico'),
        gateItem('gate-idea-3', 'approve-idea', 'Gancho genérico', true),
        gateItem('gate-cut-1', 'approve-cut', 'v1 · 08:00 · 32s'),
        gateItem('gate-cut-2', 'approve-cut', 'v2 · 09:00 · 32s'),
      ],
    },
  });
  cy.intercept('PUT', '/api/persona/pipeline', (request) => {
    if (options.failSave) {
      request.reply({ statusCode: 500, body: { success: false, error: 'boom' } });
      return;
    }
    request.reply({
      statusCode: 200,
      body: { success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: 3, nodes: request.body.nodes, edges: request.body.edges },
    });
  }).as('putPipeline');
}

function visitPersona(): void {
  cy.visit(PATH);
  cy.location('pathname', { timeout: 15_000 }).then((pathname) => {
    if (pathname === '/landing') {
      cy.loginE2EUser();
      cy.visit(PATH);
    }
  });
  cy.get('#persona-name', { timeout: 15_000 }).filter(':visible').should('have.value', 'Ana Pipeline');
}

describe('Persona — pipeline', () => {
  beforeEach(() => {
    cy.loginE2EUser();
  });

  it('edits the default template and saves it', () => {
    mockPersona({ failSave: false });
    visitPersona();
    cy.get('[data-testid="persona-kit-pipeline"]').scrollIntoView();
    cy.wait('@getPipeline');
    visible('[data-testid="pipeline-canvas"]').scrollIntoView();
    cy.screenshotForUiCoverage('persona-pipeline--graph');
    visible('[data-testid="persona-pipeline"]').within(() => {
      cy.contains('Ideias').should('be.visible');
      cy.contains('Aprovação humana').should('be.visible');
      cy.contains('Geração de vídeo').should('be.visible');
      cy.contains('Edição').should('be.visible');
      cy.contains('Publicar').should('be.visible');
      cy.get('[data-testid="pipeline-canvas"]').scrollIntoView();
      cy.get('[data-testid="pipeline-node-ideas"]').should('contain.text', 'Ideator').click();
      cy.get('[data-testid="pipeline-bot-role"]').then(($input) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        setter?.call($input[0], 'Pesquisadora');
        $input[0].dispatchEvent(new Event('input', { bubbles: true }));
      });
      cy.get('[data-testid="pipeline-bot-role"]').should('have.value', 'Pesquisadora');
      cy.get('[data-testid="pipeline-save"]').should('be.enabled');
      cy.get('[data-testid="pipeline-add-step"]').click();
    });
    cy.get('[data-testid="pipeline-add-script"]').click();
    visible('[data-testid="persona-pipeline"]').within(() => {
      cy.contains('Roteirista').should('be.visible');
      cy.get('[data-testid="pipeline-save"]').should('be.enabled');
      cy.get('[data-testid="pipeline-node-script"]').click();
      cy.get('[data-testid="pipeline-node-remove-script"]').click();
      cy.get('[data-testid="pipeline-node-script"]').should('not.exist');
      cy.get('[data-testid="pipeline-save"]').should('be.enabled');
      cy.get('[data-testid="pipeline-node-schedule"]').click();
      cy.get('[data-testid="pipeline-node-remove-schedule"]').click();
      cy.get('[data-testid="pipeline-save"]').should('be.disabled');
      cy.contains('O pipeline precisa terminar em um agendamento.').scrollIntoView().should('be.visible');
    });
  });

  it('saves a valid graph and shows a failure', () => {
    mockPersona({ failSave: false });
    visitPersona();
    cy.get('[data-testid="persona-kit-pipeline"]').scrollIntoView();
    cy.wait('@getPipeline');
    visible('[data-testid="pipeline-save"]').click();
    cy.wait('@putPipeline');
    visible('[data-testid="pipeline-saved"]').should('contain.text', 'Pipeline salvo');

    mockPersona({ failSave: true });
    visible('[data-testid="pipeline-save"]').click();
    cy.wait('@putPipeline');
    visible('[data-testid="persona-pipeline"]').contains('Não foi possível salvar o pipeline.').should('be.visible');
  });
});

export {};
