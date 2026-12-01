const PERSONA_ID = 'persona-e2e-1';
const VERIFIED_ID = '11111111-1111-4111-8111-111111111111';
const UNVERIFIED_ID = '22222222-2222-4222-8222-222222222222';

const SCENE = { outfit: { top: 'white linen shirt' }, lighting: 'soft_daylight', framing: 'waist_up' };

function script(id: string, verified: boolean) {
  return {
    id,
    personaId: PERSONA_ID,
    promptVersionId: null,
    title: verified ? 'Morning routine' : 'Night routine',
    hook: verified ? 'Nobody tells you this about mornings' : 'Nobody tells you this about nights',
    body: 'Scene 1: kitchen, coffee.',
    scene: SCENE,
    sources: [
      {
        url: 'https://example.com/study',
        title: 'Sleep study',
        excerpt: 'adults who slept seven hours reported',
      },
    ],
    sourcesVerifiedAt: verified ? '2026-11-29T00:00:00.000Z' : null,
    status: 'draft',
    reviewNote: null,
    createdAt: '2026-11-29T00:00:00.000Z',
    reviewedAt: null,
    claimedAt: null,
  };
}

function personasPayload() {
  return {
    authenticated: true,
    personas: [{ id: PERSONA_ID, name: 'E2E Persona', niche: 'e2e', avatarUrl: null, photoUrl: null }],
  };
}

function draftsPayload(scripts: ReturnType<typeof script>[]) {
  return { success: true, scripts, truncated: false };
}

function visitScripts() {
  cy.visit('/posts/scripts', {
    onBeforeLoad(win) {
      win.localStorage.setItem('post-engineer-onboarding-wizard-seen', '1');
    },
  });
}

describe('video scripts review', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    cy.intercept('GET', '/api/persona/list', personasPayload()).as('personas');
    cy.intercept('GET', '/api/scripts?status=draft', draftsPayload([script(VERIFIED_ID, true), script(UNVERIFIED_ID, false)])).as(
      'drafts',
    );
  });

  it('lists draft scripts with their verified and missing source states', () => {
    visitScripts();
    cy.wait('@drafts');
    cy.get('[data-testid="script-review-card"]').should('have.length', 2);
    cy.get('[data-testid="script-sources-verified"]').should('exist');
    cy.get('[data-testid="script-sources-missing"]').should('exist');
    cy.get('[data-testid="script-review-card"]').eq(0).should('contain.text', 'Morning routine');
    cy.get('[data-testid="script-review-card"]').eq(1).should('contain.text', 'Night routine');
    cy.get('[data-testid="script-review-card"]')
      .eq(1)
      .within(() => {
        cy.get('[data-testid="script-approve"]').should('be.disabled');
        cy.get('[data-testid="script-reject"]').should('not.be.disabled');
      });
  });

  it('approves a verified draft and shows success feedback', () => {
    cy.intercept('POST', `/api/scripts/${VERIFIED_ID}/review`, {
      success: true,
      script: { ...script(VERIFIED_ID, true), status: 'approved' },
    }).as('review');
    visitScripts();
    cy.wait('@drafts');
    cy.get('[data-testid="script-review-card"]')
      .eq(0)
      .within(() => {
        cy.get('[data-testid="script-approve"]').click();
      });
    cy.wait('@review').its('request.body').should('deep.equal', { decision: 'approve' });
    cy.get('[data-testid="scripts-feedback"]').should('exist');
  });

  it('rejects a draft with a note and sends the note', () => {
    cy.intercept('POST', `/api/scripts/${UNVERIFIED_ID}/review`, {
      success: true,
      script: { ...script(UNVERIFIED_ID, false), status: 'rejected' },
    }).as('review');
    visitScripts();
    cy.wait('@drafts');
    cy.get('[data-testid="script-review-card"]')
      .eq(1)
      .within(() => {
        cy.get('[data-testid="script-review-note"]').type('Too long, cut the intro.');
        cy.get('[data-testid="script-reject"]').click();
      });
    cy.wait('@review').its('request.body').should('deep.equal', { decision: 'reject', note: 'Too long, cut the intro.' });
    cy.get('[data-testid="scripts-feedback"]').should('exist');
  });

  it('shows an error when the review request fails', () => {
    cy.intercept('POST', `/api/scripts/${VERIFIED_ID}/review`, {
      statusCode: 500,
      body: { success: false, code: 'INTERNAL_ERROR' },
    }).as('reviewFail');
    visitScripts();
    cy.wait('@drafts');
    cy.get('[data-testid="script-review-card"]')
      .eq(0)
      .within(() => {
        cy.get('[data-testid="script-approve"]').click();
      });
    cy.wait('@reviewFail');
    cy.get('[data-testid="scripts-error"]').should('exist');
  });

  it('shows the empty state when no draft waits', () => {
    cy.intercept('GET', '/api/scripts?status=draft', draftsPayload([])).as('draftsEmpty');
    visitScripts();
    cy.wait('@draftsEmpty');
    cy.get('[data-testid="script-review-card"]').should('not.exist');
    cy.contains('Nenhum roteiro esperando').should('exist');
  });

  it('shows the truncated note when more drafts wait', () => {
    cy.intercept('GET', '/api/scripts?status=draft', {
      success: true,
      scripts: [script(VERIFIED_ID, true)],
      truncated: true,
    }).as('draftsTruncated');
    visitScripts();
    cy.wait('@draftsTruncated');
    cy.get('[data-testid="scripts-truncated"]').should('exist');
  });

  it('shows the loading skeleton while drafts load', () => {
    cy.intercept('GET', '/api/scripts?status=draft', {
      delay: 2000,
      body: draftsPayload([script(VERIFIED_ID, true)]),
    }).as('draftsSlow');
    visitScripts();
    cy.get('[data-testid="scripts-loading"]').should('exist');
    cy.wait('@draftsSlow');
    cy.get('[data-testid="script-review-card"]').should('have.length', 1);
  });

  it('shows the load error when drafts fail to load', () => {
    cy.intercept('GET', '/api/scripts?status=draft', { statusCode: 500, body: { success: false } }).as('draftsFail');
    visitScripts();
    cy.wait('@draftsFail');
    cy.contains('Não foi possível carregar os roteiros.').should('exist');
  });
});

export {};
