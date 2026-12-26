import { promptDetail } from '../support/prompt-mocks';

const DAILY_NEWS = {
  slug: 'daily-news',
  title: 'Daily news becomes a video',
  source: 'community',
  visibility: 'public',
  verified: true,
};

function visitEnglish(path: string) {
  cy.visit(path, {
    onBeforeLoad(win) {
      win.localStorage.setItem('social-hub-locale', 'en');
    },
  });
}

function stubPrompts() {
  cy.intercept('GET', '/api/prompts', { statusCode: 200, body: { success: true, prompts: [DAILY_NEWS] } }).as('listPrompts');
  cy.intercept('GET', '/api/prompts/daily-news', {
    statusCode: 200,
    body: { success: true, prompt: { ...promptDetail(DAILY_NEWS, 'Pick one story of the day.'), version: 2 } },
  }).as('getPrompt');
}

describe('Setup page and prompt detail', () => {
  it('shows the API key and MCP setup steps to a visitor', () => {
    visitEnglish('/recipes');
    cy.contains('h1', 'Connect your agent').should('be.visible');
    cy.contains('h2', 'Create your API key').should('be.visible');
    cy.contains('h2', 'Send the setup prompt to your agent').should('be.visible');
    cy.get('[data-testid="public-prompts-section"]').should('not.exist');
    cy.get('[data-testid="my-prompts-section"]').should('not.exist');
  });

  it('shows a Portuguese visitor the setup steps', () => {
    cy.visit('/recipes');
    cy.contains('h1', 'Conecte seu agente').should('be.visible');
    cy.contains('h2', 'Crie sua API key').should('be.visible');
    cy.contains('h2', 'Mande o prompt de setup ao seu agente').should('be.visible');
  });

  it('shows a signed-out visitor the sign-in step and the setup prompt', () => {
    stubPrompts();
    visitEnglish('/recipes');
    cy.get('[data-testid="recipes-sign-in-cta"]')
      .should('be.visible')
      .and('have.attr', 'href', '/login?next=/recipes');
    cy.get('[data-testid="create-api-key-form"]').should('not.exist');
    cy.get('[data-testid="mcp-install-prompt"]')
      .scrollIntoView()
      .should('contain', '<MY_API_KEY>');
  });

  it('redirects the old /api-keys page to the setup page', () => {
    visitEnglish('/api-keys');
    cy.location('pathname').should('eq', '/recipes');
  });

  it('shows a prompt detail page with its text and copy button', () => {
    stubPrompts();
    visitEnglish('/recipes/daily-news');
    cy.wait('@getPrompt');
    cy.contains('h1', 'Daily news becomes a video').should('be.visible');
    cy.contains('Version 2').should('be.visible');
    cy.get('[data-testid="full-prompt"]').should('contain', 'Pick one story of the day.');
    cy.contains('button', 'Copy this prompt').should('be.visible');
    cy.get('a[href="/recipes#prompts"]').should('be.visible');
  });

  it('shows a not-found line with a back link for an unknown slug', () => {
    cy.intercept('GET', '/api/prompts/no-such-prompt', { statusCode: 404, body: { success: false, code: 'PROMPT_NOT_FOUND' } }).as('missing');
    visitEnglish('/recipes/no-such-prompt');
    cy.wait('@missing');
    cy.contains('This prompt does not exist yet.').should('be.visible');
    cy.get('a[href="/recipes#prompts"]').should('be.visible');
  });
});

export {};
