import { freezeWindowDate, screenshotFrozenNowMs } from '../capture-mode';

const PERSONA_ID = 'persona-e2e-1';
const ITEM_ID = '33333333-3333-4333-8333-333333333333';

function visitReview() {
  cy.visit('/posts/review', {
    onBeforeLoad(win) {
      freezeWindowDate(win, screenshotFrozenNowMs);
      win.localStorage.setItem('post-engineer-onboarding-wizard-seen', '1');
      win.localStorage.setItem('social-hub-locale', 'pt');
    },
  });
}

function gateItem(overrides: Record<string, unknown> = {}) {
  return {
    id: ITEM_ID,
    personaId: PERSONA_ID,
    pipelineId: '22222222-2222-4222-8222-222222222222',
    parentItemId: null,
    pipelineVersion: 2,
    nodeId: 'gate',
    status: 'ready',
    claimExpiresAt: null,
    loopCount: 0,
    rejectComments: [],
    output: { text: 'Fio pronto para o gate', links: ['https://example.com/brief'] },
    createdAt: new Date(screenshotFrozenNowMs - 30 * 60 * 60 * 1000).toISOString(),
    nodeLabel: 'Gate do dono',
    overdue: true,
    ...overrides,
  };
}

function interceptJoins() {
  cy.intercept('GET', '/api/persona/list', {
    authenticated: true,
    personas: [{ id: PERSONA_ID, name: 'E2E Persona', niche: 'e2e', avatarUrl: null, photoUrl: null }],
  }).as('personas');
  cy.intercept('GET', '/api/account', { authenticated: true, accounts: [] }).as('accounts');
  cy.intercept('GET', '/api/schedule', { success: true, schedules: [] }).as('schedules');
  cy.intercept('GET', '/api/schedule/status*', { success: true, upcoming: [], recent: [], hasAnyPost: false }).as('status');
}

describe('Pipeline gate inbox', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    interceptJoins();
  });

  it('shows the items parked at the gate and approves one', () => {
    cy.intercept('GET', '/api/pipeline/items?gate=1', { success: true, items: [gateItem()] }).as('gate');
    cy.intercept('POST', '/api/pipeline/decide', { success: true, item: null }).as('decide');
    visitReview();

    cy.get('[data-testid=gate-inbox]', { timeout: 20000 }).should('contain', 'E2E Persona');
    cy.get('[data-testid=gate-node]').should('contain', 'Gate do dono');
    cy.get('[data-testid=gate-overdue]').should('exist');
    cy.get('[data-testid=gate-payload-text]').should('contain', 'Fio pronto para o gate');
    cy.get('[data-testid=gate-payload-link]').should('have.attr', 'href', 'https://example.com/brief');
    cy.get('[data-testid=gate-inbox]').scrollIntoView();
    if (Cypress.env('captureUiScreenshots')) {
      cy.screenshot('pipeline-gate--inbox', { capture: 'viewport', overwrite: true });
    }
    cy.get('[data-testid=gate-approve]').click();
    cy.wait('@decide', { timeout: 10000 }).its('request.body').should('deep.equal', { itemId: ITEM_ID, decision: 'approve' });
  });

  it('rejects an item with a reason', () => {
    cy.intercept('GET', '/api/pipeline/items?gate=1', { success: true, items: [gateItem()] }).as('gate');
    cy.intercept('POST', '/api/pipeline/decide', { success: true, item: null }).as('decide');
    visitReview();

    cy.get('[data-testid=gate-reject]', { timeout: 20000 }).click();
    cy.get('[data-testid=gate-comment]').type('falta o hook');
    cy.get('[data-testid=gate-confirm-reject]').click();
    cy.wait('@decide', { timeout: 10000 })
      .its('request.body')
      .should('deep.equal', { itemId: ITEM_ID, decision: 'reject', comment: 'falta o hook' });
  });

  it('answers an empty gate', () => {
    cy.intercept('GET', '/api/pipeline/items?gate=1', { success: true, items: [] }).as('gate');
    visitReview();

    cy.get('[data-testid=gate-empty]', { timeout: 20000 }).should('contain', 'Nada à espera no gate');
    cy.get('[data-testid=gate-item]').should('not.exist');
  });

  it('keeps the inbox visible when the gate read fails', () => {
    cy.intercept('GET', '/api/pipeline/items?gate=1', { statusCode: 500, body: { success: false } }).as('gate');
    visitReview();

    cy.get('[data-testid=gate-load-error]', { timeout: 20000 }).should('exist');
    cy.get('[data-testid=gate-retry]').click();
    cy.wait('@gate');
  });
});
