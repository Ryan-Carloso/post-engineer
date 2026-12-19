const PERSONA_ID = 'persona-e2e-1';
const VERIFIED_ID = '11111111-1111-4111-8111-111111111111';
const SECOND_ID = '22222222-2222-4222-8222-222222222222';

const SCENE = { outfit: { top: 'white linen shirt' }, lighting: 'soft_daylight', framing: 'waist_up' };

function script(id: string, first: boolean) {
  return {
    id,
    personaId: PERSONA_ID,
    promptVersionId: null,
    title: first ? 'Morning routine' : 'Night routine',
    hook: first ? 'Nobody tells you this about mornings' : 'Nobody tells you this about nights',
    body: 'Scene 1: kitchen, coffee.',
    scene: SCENE,
    sources: [
      {
        url: 'https://example.com/study',
        title: 'Sleep study',
        excerpt: 'adults who slept seven hours reported',
      },
    ],
    sourcesVerifiedAt: '2026-11-29T00:00:00.000Z',
    status: 'ready',
    releaseNote: null,
    createdAt: '2026-11-29T00:00:00.000Z',
    claimedAt: null,
  };
}

function personasPayload() {
  return {
    authenticated: true,
    personas: [{ id: PERSONA_ID, name: 'E2E Persona', niche: 'e2e', avatarUrl: null, photoUrl: null }],
  };
}

function scriptsPayload(scripts: ReturnType<typeof script>[]) {
  return { success: true, scripts, truncated: false };
}

function visitScripts() {
  cy.visit('/posts/scripts', {
    onBeforeLoad(win) {
      win.localStorage.setItem('post-engineer-onboarding-wizard-seen', '1');
    },
  });
}

describe('video scripts queue', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    cy.intercept('GET', '/api/persona/list', personasPayload()).as('personas');
    cy.intercept('GET', '/api/scripts?status=ready', scriptsPayload([script(VERIFIED_ID, true), script(SECOND_ID, false)])).as(
      'scripts',
    );
  });

  it('lists the queued scripts with their sources and nothing to decide', () => {
    visitScripts();
    cy.wait('@scripts');
    cy.get('[data-testid="script-card"]').should('have.length', 2);
    cy.get('[data-testid="script-sources-verified"]').should('have.length', 2);
    cy.get('[data-testid="script-card"]').eq(0).should('contain.text', 'Morning routine');
    cy.get('[data-testid="script-card"]').eq(1).should('contain.text', 'Night routine');
    cy.get('[data-testid="script-card"] textarea').should('not.exist');
  });

  it('shows the empty state when no script waits', () => {
    cy.intercept('GET', '/api/scripts?status=ready', scriptsPayload([])).as('scriptsEmpty');
    visitScripts();
    cy.wait('@scriptsEmpty');
    cy.get('[data-testid="script-card"]').should('not.exist');
    cy.contains('Nenhum roteiro esperando').should('exist');
  });

  it('shows the truncated note when more scripts wait', () => {
    cy.intercept('GET', '/api/scripts?status=ready', {
      success: true,
      scripts: [script(VERIFIED_ID, true)],
      truncated: true,
    }).as('scriptsTruncated');
    visitScripts();
    cy.wait('@scriptsTruncated');
    cy.get('[data-testid="scripts-truncated"]').should('exist');
  });

  it('shows the loading skeleton while scripts load', () => {
    cy.intercept('GET', '/api/scripts?status=ready', {
      delay: 2000,
      body: scriptsPayload([script(VERIFIED_ID, true)]),
    }).as('scriptsSlow');
    visitScripts();
    cy.get('[data-testid="scripts-loading"]').should('exist');
    cy.wait('@scriptsSlow');
    cy.get('[data-testid="script-card"]').should('have.length', 1);
  });

  it('shows the load error when scripts fail to load', () => {
    cy.intercept('GET', '/api/scripts?status=ready', { statusCode: 500, body: { success: false } }).as('scriptsFail');
    visitScripts();
    cy.wait('@scriptsFail');
    cy.contains('Não foi possível carregar os roteiros.').should('exist');
  });
});

export {};
