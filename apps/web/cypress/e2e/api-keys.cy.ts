describe('API Keys in the prompts hub — UI & E2E', () => {
  beforeEach(() => {
    cy.loginE2EUser();

    cy.intercept('GET', '**/auth/v1/user*', {
      statusCode: 200,
      body: { id: 'user-1', user_metadata: { name: 'Cypress User', avatar_url: '' } },
    }).as('getSession');

    cy.intercept('GET', '/api/api-keys', {
      statusCode: 200,
      body: { success: true, keys: [] },
    }).as('getApiKeys');


    cy.on('window:confirm', () => true);
    cy.get('[data-testid="revoke-key-btn-key-1"]').click();
    cy.wait('@revokeApiKey');
  });

  it('renames an active key', () => {
    cy.intercept('GET', '/api/persona/list', {
      statusCode: 200,
      body: {
        authenticated: true,
        personas: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Ana', aiLabel: false }],
      },
    });
    cy.intercept('GET', '/api/api-keys', {
      statusCode: 200,
      body: {
        success: true,
        keys: [
          {
            id: 'key-1',
            name: 'Production Server',
            keyPrefix: 'pe_live_prod1234...',
            createdAt: '2026-09-18T10:00:00.000Z',
            lastUsedAt: null,
            revokedAt: null,
          },
        ],
      },
    });
    cy.intercept('PATCH', '/api/api-keys/key-1', {
      statusCode: 200,
      body: { success: true, key: { id: 'key-1', name: 'Renamed Server', keyPrefix: 'pe_live_prod1234...', createdAt: '2026-09-18T10:00:00.000Z', lastUsedAt: null, revokedAt: null } },
    }).as('updateApiKey');

    cy.visit('/recipes');
    cy.get('[data-testid="manage-keys"] summary', { timeout: 15_000 }).scrollIntoView().click();
    cy.get('[data-testid="edit-key-btn-key-1"]').filter(':visible').click();
    cy.get('[data-testid="edit-api-key-form"]').should('be.visible');
    cy.get('[data-testid="api-key-name-input"]').clear().type('Renamed Server');
    cy.get('[data-testid="save-api-key-btn"]').click();
    cy.wait('@updateApiKey').its('request.body').should('deep.equal', {
      name: 'Renamed Server',
    });
  });

  it('copies the MCP install prompt and shows the confirmation label', () => {
    cy.visit('/recipes', {
      onBeforeLoad(win) {
        cy.stub(win.navigator.clipboard, 'writeText').resolves();
      },
    });
    cy.get('[data-testid="nav-brand"]', { timeout: 15_000 });
    cy.get('[data-testid="copy-mcp-prompt-btn"]', { timeout: 15_000 })
      .scrollIntoView()
      .should('be.visible')
      .and('contain', 'Copiar prompt')
      .click();
    cy.get('[data-testid="copy-mcp-prompt-btn"]').should('contain', 'Copiado!');
    cy.get('[data-testid="mcp-install-prompt"]')
      .scrollIntoView()
      .should('contain', 'post-engineer-mcp');
  });
});

export {};
