const POST_ID = '11111111-1111-4111-8111-111111111111';

function visitPosts() {
  cy.visit('/posts', {
    onBeforeLoad(win) {
      win.localStorage.setItem('post-engineer-onboarding-wizard-seen', '1');
    },
  });
}

describe('Posts pipeline', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    cy.intercept('GET', '/api/persona/list', {
      authenticated: true,
      personas: [{ id: 'persona-e2e-1', name: 'E2E Persona', aiLabel: false }],
    });
    cy.intercept('GET', '/api/account', { authenticated: true, accounts: [] });
    cy.intercept('GET', '/api/schedule', { success: true, schedules: [] });
    cy.intercept('GET', '/api/schedule/status*', { success: true, slots: [], truncated: false, upcoming: [], recent: [], hasAnyPost: true });
    cy.intercept('GET', '/api/pipeline/posts', {
      success: true,
      truncated: false,
      posts: [
        {
          id: POST_ID,
          title: 'Roteiro da manhã',
          pipelineStatus: 'script_awaiting_approval',
          pipelineError: null,
          script: 'Acorda e grava.',
          rejectedReason: null,
          slotAt: new Date().toISOString(),
          status: 'pending',
          personaId: 'persona-e2e-1',
          personaName: 'E2E Persona',
          providers: ['youtube'],
          createdByKeyId: 'key-1',
          createdByKeyName: 'Agente',
          mediaKind: null,
          mediaRef: null,
        },
      ],
    }).as('pipeline');
  });

  it('opens on the pipeline board and approves a script into video generation', () => {
    cy.intercept('PATCH', `/api/pipeline/posts/${POST_ID}`, (req) => {
      expect(req.body.status).to.eq('video_generating');
      req.reply({
        success: true,
        post: { id: POST_ID, pipelineStatus: 'video_generating', title: 'Roteiro da manhã' },
      });
    }).as('approve');
    cy.intercept('GET', '/api/pipeline/posts', {
      success: true,
      truncated: false,
      posts: [
        {
          id: POST_ID,
          title: 'Roteiro da manhã',
          pipelineStatus: 'video_generating',
          pipelineError: null,
          script: 'Acorda e grava.',
          rejectedReason: null,
          slotAt: new Date().toISOString(),
          status: 'pending',
          personaId: 'persona-e2e-1',
          personaName: 'E2E Persona',
          providers: ['youtube'],
          createdByKeyId: 'key-1',
          createdByKeyName: 'Agente',
          mediaKind: null,
          mediaRef: null,
        },
      ],
    });

    visitPosts();
    cy.get('[data-testid=posts-tab-pipeline]').should('have.attr', 'aria-selected', 'true');
    cy.get('[data-testid=pipeline-tab-badge]').should('contain', '1');
    cy.get('[data-testid=nav-posts-approval-badge]').should('contain', '1');
    cy.contains('[data-testid=pipeline-card-' + POST_ID + ']', 'Roteiro da manhã').within(() => {
      cy.contains('E2E Persona').should('be.visible');
      cy.contains('Agente').should('be.visible');
      cy.contains('button', 'Aprovar').click();
    });
    cy.wait('@approve');
  });
});
