import { promptDetail } from '../support/prompt-mocks';

function ownPrompt(slug: string, visibility: string) {
  return { slug, title: `Title ${slug}`, source: 'own', visibility, verified: false };
}

const COMMUNITY = {
  slug: 'shared-by-someone',
  title: 'Shared by someone',
  source: 'community',
  visibility: 'public',
  verified: false,
};

function visitEnglish(path: string) {
  cy.visit(path, {
    onBeforeLoad(win) {
      win.localStorage.setItem('social-hub-locale', 'en');
    },
  });
}

describe('Your prompts on the prompts page', () => {
  beforeEach(() => {
    cy.viewport(1280, 1100);
    cy.loginE2EUser();
  });

  it('lists own prompts with their visibility, then creates one', () => {
    let prompts: unknown[] = [ownPrompt('mine', 'private'), COMMUNITY];
    cy.intercept('GET', '/api/prompts', (request) => {
      request.reply({ statusCode: 200, body: { success: true, prompts } });
    }).as('listPrompts');
    cy.intercept('POST', '/api/prompts', (request) => {
      prompts = [...prompts, ownPrompt('fresh-one', 'private')];
      request.reply({
        statusCode: 201,
        body: { success: true, prompt: promptDetail(ownPrompt('fresh-one', 'private'), request.body.prompt) },
      });
    }).as('createPrompt');

    visitEnglish('/prompts');
    cy.wait('@listPrompts');
    cy.get('[data-testid="user-prompt-visibility-mine"]').scrollIntoView().should('contain', 'Private');
    cy.get('[data-testid="my-prompts-section"] [data-testid="user-prompt-shared-by-someone"]').should('not.exist');

    cy.get('[data-testid="new-user-prompt-btn"]').click();
    cy.get('[data-testid="user-prompt-form"]').within(() => {
      cy.contains('label', 'Title').find('input').type('Fresh one');
      cy.contains('label', 'Prompt text').find('textarea').type('Write three beats.');
      cy.get('[data-testid="user-prompt-kind"]').click();
    });
    cy.contains('[role="option"]', 'Script').click();
    cy.get('[data-testid="user-prompt-kind"]').should('contain', 'Script');
    cy.get('[data-testid="user-prompt-kind"]').click();
    cy.get('[role="listbox"]:visible').should('not.exist');
    cy.get('[data-testid="user-prompt-form"]').within(() => {
      cy.contains('button', 'Save').click();
    });
    cy.wait('@createPrompt').its('request.body').should('deep.equal', {
      title: 'Fresh one',
      prompt: 'Write three beats.',
      kind: 'script',
      visibility: 'private',
    });
    cy.get('[data-testid="user-prompt-form"]').should('not.exist');
    cy.get('[data-testid="user-prompt-fresh-one"]').should('be.visible');
  });

  it('makes a private prompt public straight from its row', () => {
    let prompts: unknown[] = [ownPrompt('mine', 'private')];
    cy.intercept('GET', '/api/prompts', (request) => {
      request.reply({ statusCode: 200, body: { success: true, prompts } });
    }).as('listPrompts');
    cy.intercept('PATCH', '/api/prompts/mine', (request) => {
      prompts = [ownPrompt('mine', 'public')];
      request.reply({ statusCode: 200, body: { success: true, prompt: promptDetail(ownPrompt('mine', 'public'), 'Text') } });
    }).as('makePublic');

    visitEnglish('/prompts');
    cy.wait('@listPrompts');
    cy.get('[data-testid="user-prompt-menu-mine"]').scrollIntoView().click();
    cy.contains('[role="menuitem"]', 'Make public').click();
    cy.wait('@makePublic').its('request.body').should('deep.equal', { visibility: 'public' });
    cy.get('[data-testid="user-prompt-visibility-mine"]').should('contain', 'Public');
  });
});

export {};
