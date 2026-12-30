const E2E_OAUTH_CLIENT_ID = 'e2e-oauth-client';
const E2E_REDIRECT_PATH = '/oauth/e2e-callback';
const E2E_CODE_CHALLENGE = 'cN373aQuwazeknrPA5fAG6CwQu3FHIAvMAurDV7ghOw';

function baseUrl(): string {
  const url = Cypress.config('baseUrl');
  if (!url) {
    throw new Error('Cypress baseUrl is required for the OAuth consent spec');
  }
  return url;
}

function authorizeUrl(appUrl: string): string {
  const url = new URL('/oauth/authorize', appUrl);
  url.search = new URLSearchParams({
    client_id: E2E_OAUTH_CLIENT_ID,
    redirect_uri: `${appUrl}${E2E_REDIRECT_PATH}`,
    response_type: 'code',
    scope: 'mcp:tools offline_access',
    state: 'e2e-state',
    code_challenge: E2E_CODE_CHALLENGE,
    code_challenge_method: 'S256',
    resource: `${appUrl}/mcp`,
  }).toString();
  return url.toString();
}

describe('OAuth consent — signed request', () => {
  it('shows the client, the scopes and the all-personas notice before the buttons', () => {
    cy.loginE2EUser();
    const appUrl = baseUrl();

    cy.visit(authorizeUrl(appUrl));

    cy.location('pathname').should('eq', '/oauth/consent');
    cy.contains('h1', 'Conectar E2E MCP client?').should('be.visible');
    cy.contains('Este aplicativo quer agir no seu Post Engineer').should('be.visible');

    cy.get('[data-testid="oauth-destination"]')
      .should('be.visible')
      .and('contain', new URL(appUrl).host)
      .and('contain', 'Aplicativo não verificado');

    cy.get('[data-testid="oauth-persona-notice"]')
      .should('be.visible')
      .and('contain', 'todas as suas personas')
      .and('contain', 'inclusive as que você criar depois');

    cy.contains('code', 'mcp:tools').should('be.visible');
    cy.contains('code', 'offline_access').should('be.visible');

    cy.contains('button', 'Autorizar acesso').should('be.visible').and('be.enabled');
    cy.contains('button', 'Negar').should('be.visible').and('be.enabled');
  });
});

export {};
