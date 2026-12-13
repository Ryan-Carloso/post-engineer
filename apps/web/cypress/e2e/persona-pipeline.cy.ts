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
  return {
    nodes: [
      { id: 'ideas', type: 'ideas', position: { x: 0, y: 40 }, config: config('Ideator') },
      { id: 'approve-idea', type: 'human_approval', position: { x: 280, y: 40 }, config: config('Human') },
      { id: 'generate', type: 'generate', position: { x: 560, y: 40 }, config: config('Generator') },
      { id: 'edit', type: 'edit', position: { x: 40, y: 220 }, config: config('Editor', { captions: true }) },
      { id: 'approve-cut', type: 'human_approval', position: { x: 320, y: 220 }, config: config('Human', { rejectTargetId: 'edit', maxLoops: 3 }) },
      { id: 'schedule', type: 'schedule', position: { x: 600, y: 220 }, config: config('Publisher') },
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
      counts: {},
      queue: { ready: 0, claimed: 0, oldestReadyAt: null },
    },
  }).as('getPipeline');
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
    visible('[data-testid="persona-kit-step-pipeline"]').click();
    cy.wait('@getPipeline');
    visible('[data-testid="pipeline-canvas"]').scrollIntoView();
    if (Cypress.env('captureUiScreenshots')) {
      cy.screenshot('persona-pipeline--graph', { capture: 'viewport', overwrite: true });
    }
    visible('[data-testid="persona-pipeline"]').within(() => {
      cy.contains('Ideias').should('be.visible');
      cy.contains('Aprovação humana').should('be.visible');
      cy.contains('Gerar').should('be.visible');
      cy.contains('Edição').should('be.visible');
      cy.contains('Agendar').should('be.visible');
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
      cy.get('[data-testid="pipeline-node-remove-script"]').click();
      cy.get('[data-testid="pipeline-node-script"]').should('not.exist');
      cy.get('[data-testid="pipeline-save"]').should('be.enabled');
      cy.get('[data-testid="pipeline-node-remove-schedule"]').click();
      cy.get('[data-testid="pipeline-save"]').should('be.disabled');
      cy.contains('O pipeline precisa terminar em um agendamento.').scrollIntoView().should('be.visible');
    });
  });

  it('saves a valid graph and shows a failure', () => {
    mockPersona({ failSave: false });
    visitPersona();
    visible('[data-testid="persona-kit-step-pipeline"]').click();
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
