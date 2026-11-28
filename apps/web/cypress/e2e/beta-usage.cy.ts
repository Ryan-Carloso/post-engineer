const DISCORD_URL = 'https://discord.gg/ukmCXMCDJ';
const GITHUB_URL = 'https://github.com/Ryan-Carloso/post-engineer';

function interceptShellData(): void {
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: { authenticated: true, accounts: [], message: 'ok' },
  });
  cy.intercept('GET', '/api/schedule', { statusCode: 200, body: { success: true, schedules: [] } });
  cy.intercept('GET', '/api/schedule/status**', { statusCode: 200, body: { success: true, upcoming: [], recent: [] } });
  cy.intercept('GET', '/api/persona/list', { statusCode: 200, body: { authenticated: true, personas: [] } });
  cy.intercept('GET', '/api/share-links', { statusCode: 200, body: { success: true, links: [] } });
}

describe('Beta usage in the sidebar', () => {
  beforeEach(() => {
    cy.viewport(1280, 1000);
    cy.loginE2EUser();
    interceptShellData();
    cy.visit('/account', {
      onBeforeLoad(win) {
        win.localStorage.setItem('post-engineer-onboarding-wizard-seen', '1');
      },
    });
  });

  it('shows the admitted account its month post count against the limit, with no banner', () => {
    cy.get('aside [data-testid="beta-usage-card"]').should('be.visible').and('contain.text', 'Beta grátis');
    cy.get('aside [data-testid="beta-usage-count"]').invoke('text').should('match', /^\d+\/200$/);
    cy.get('aside [role="progressbar"]').should('have.attr', 'aria-valuemax', '200');
    cy.get('[data-testid="access-inactive-card"]').should('not.exist');
  });

  it('sends questions to WhatsApp or Discord and asks for a GitHub star from the sidebar', () => {
    cy.get('aside [data-testid="community-whatsapp"]').should('have.attr', 'href').and('include', 'https://wa.me/351962248268');
    cy.get('aside [data-testid="community-discord"]').should('have.attr', 'href', DISCORD_URL).and('have.attr', 'target', '_blank');
    cy.get('aside [data-testid="community-github-star"]')
      .should('have.attr', 'href', GITHUB_URL)
      .and('contain.text', 'Dar estrela no GitHub');
  });
});

export {};
