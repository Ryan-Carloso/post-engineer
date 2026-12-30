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

    cy.intercept('GET', '/api/persona/list', {
      statusCode: 200,
      body: { authenticated: true, personas: [] },
    }).as('getPersonas');
  });

  it('renders the key manager and the setup prompt as steps 1 and 2 of /recipes', () => {
    cy.visit('/recipes');
    cy.location('pathname').should('eq', '/recipes');

    cy.contains('h2', 'Crie sua API key').should('be.visible');
    cy.get('[data-testid="open-create-api-key"]').scrollIntoView().click();
    cy.get('[data-testid="create-api-key-form"]').should('be.visible');
    cy.get('[data-testid="api-key-cancel"]').click();
    cy.get('[data-testid="create-api-key-form"]').should('not.exist');
    cy.get('[data-testid="manage-keys"] summary').scrollIntoView().click();
    cy.get('[data-testid="api-keys-empty-state"]')
      .should('be.visible')
      .and('contain', 'Nenhuma API key ainda');

    cy.contains('h2', 'Mande o prompt de setup ao seu agente')
      .scrollIntoView()
      .should('be.visible');
    cy.get('[data-testid="copy-mcp-prompt-btn"]').scrollIntoView().should('be.visible');
    cy.get('[data-testid="mcp-install-prompt"]').should('contain', '<MINHA_API_KEY>');
  });

  it('redirects the old /api-keys page to /recipes', () => {
    cy.visit('/api-keys');
    cy.location('pathname').should('eq', '/recipes');
    cy.get('[data-testid="open-create-api-key"]', { timeout: 15_000 }).should('be.visible');
  });

  it('navigates to the key manager from the profile area', () => {
    cy.visit('/account');
    cy.get('[data-testid=account-page]').should('be.visible');
    cy.get('[data-testid=top-bar] nav a[href="/recipes"]').click();
    cy.location('pathname').should('eq', '/recipes');
    cy.get('[data-testid="open-create-api-key"]', { timeout: 15_000 }).should('be.visible');
  });

  it('generates a new API key, displays it once, and keeps it out of the setup prompt', () => {
    cy.intercept('POST', '/api/api-keys', {
      statusCode: 201,
      body: {
        success: true,
        id: 'key-test-123',
        name: 'MCP Automation',
        key: 'pe_live_1234567890abcdef1234567890abcdef',
        keyPrefix: 'pe_live_12345678...',
        createdAt: new Date().toISOString(),
      },
    }).as('createApiKey');

    cy.visit('/recipes');
    cy.get('[data-testid="open-create-api-key"]', { timeout: 15_000 }).scrollIntoView().click();
    cy.get('[data-testid="create-api-key-form"]').should('be.visible');

    cy.get('[data-testid="api-key-name-input"]').type('MCP Automation');
    cy.get('[data-testid="submit-create-key-btn"]').click();

    cy.wait('@createApiKey');

    cy.get('[data-testid="api-key-created-banner"]').scrollIntoView().should('be.visible');
    cy.get('[data-testid="raw-api-key-value"]').should('have.value', 'pe_live_1234567890abcdef1234567890abcdef');
    cy.get('[data-testid="copy-api-key-btn"]').should('be.visible');
    cy.get('[data-testid="mcp-install-prompt"]')
      .should('contain', '<MINHA_API_KEY>')
      .and('not.contain', 'pe_live_1234567890abcdef1234567890abcdef');
  });

  it('allows revoking an active API key', () => {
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
    }).as('getApiKeysWithKey');

    cy.intercept('DELETE', '/api/api-keys/key-1', {
      statusCode: 200,
      body: { success: true },
    }).as('revokeApiKey');

    cy.visit('/recipes');
    cy.location('pathname').should('eq', '/recipes');
    cy.get('[data-testid="manage-keys"] summary', { timeout: 15_000 }).scrollIntoView().click();
    cy.get('[data-testid="api-key-row-key-1"]').scrollIntoView().within(() => {
      cy.contains('Production Server').should('be.visible');
      cy.contains('pe_live_prod1234...').should('be.visible');
      cy.contains('Ativa').should('be.visible');
    });

    cy.on('window:confirm', () => true);
    cy.get('[data-testid="revoke-key-btn-key-1"]').click();
    cy.wait('@revokeApiKey');
  });

  it('lists the connected apps and disconnects one after confirmation', () => {
    const app = {
      clientId: 'mcp_client_1',
      name: 'ChatGPT',
      hosts: ['chatgpt.com'],
      lastAccessAt: '2026-12-20T12:00:00.000Z',
    };
    let apps = [app];
    cy.intercept('GET', '/api/connected-apps', (req) => {
      req.reply({ statusCode: 200, body: { success: true, apps } });
    }).as('getConnectedApps');
    cy.intercept('POST', '/api/connected-apps/disconnect', (req) => {
      apps = [];
      req.reply({ statusCode: 200, body: { success: true, disconnected: true } });
    }).as('disconnectApp');

    cy.visit('/recipes');
    cy.get('[data-testid="connected-apps"]', { timeout: 15_000 }).scrollIntoView().within(() => {
      cy.contains('h2', 'Apps conectados').should('be.visible');
      cy.contains('chatgpt.com').should('be.visible');
      cy.contains('button', 'Desconectar').click();
    });
    cy.get('[data-testid="confirm-dialog"]').should('be.visible').and('contain', 'até 1 hora');
    cy.get('[data-testid="confirm-dialog-confirm"]').click();
    cy.wait('@disconnectApp').its('request.body').should('deep.equal', { clientId: 'mcp_client_1' });
    cy.get('[data-testid="connected-apps"]').should('not.exist');
  });

  it('renames an active key', () => {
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
