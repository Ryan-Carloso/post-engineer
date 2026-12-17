const UNKNOWN_PATHS = ['/some-unknown', '/landing-v2'];

const SIGNED_OUT_HREFS = ['/login', '/landing'];
const SIGNED_IN_HREFS = ['/', '/api-documentation.txt'];

function expectHttp404(path: string): void {
  cy.request({ url: path, failOnStatusCode: false }).its('status').should('eq', 404);
}

function expectNotFoundLinks(hrefs: string[]): void {
  cy.get('body', { timeout: 10_000 }).should(($body) => {
    const heading = $body
      .find('h1')
      .filter((_, element) => element.textContent?.trim() === 'Esse link não existe. O Post Engineer, sim.');
    expect(heading).to.have.length(1);
    expect(
      heading
        .parent()
        .find('a')
        .toArray()
        .map((link) => link.getAttribute('href')),
    ).to.deep.equal(hrefs);
  });
}

function interceptShellData(): void {
  cy.intercept('GET', '**/auth/v1/user*', {
    statusCode: 200,
    body: { id: 'user-1', user_metadata: { name: 'Cypress User', avatar_url: '' } },
  }).as('getSession');
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: { authenticated: true, accounts: [], message: 'ok' },
  });
  cy.intercept('GET', '/api/schedule', {
    statusCode: 200,
    body: { success: true, schedules: [] },
  });
  cy.intercept('GET', '/api/schedule/status**', {
    statusCode: 200,
    body: { success: true, upcoming: [], recent: [] },
  });
}

describe('404 page — signed out', () => {
  beforeEach(() => {
    cy.clearCookies();
  });

  UNKNOWN_PATHS.forEach((path) => {
    it(`answers ${path} with HTTP 404 and the sign-up and how-it-works links`, () => {
      expectHttp404(path);

      cy.visit(path, { failOnStatusCode: false });

      cy.url().should('include', path);
      expectNotFoundLinks(SIGNED_OUT_HREFS);
    });
  });
});

describe('404 page — signed in', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    interceptShellData();
  });

  UNKNOWN_PATHS.forEach((path) => {
    it(`answers ${path} with HTTP 404 and the dashboard and docs links`, () => {
      expectHttp404(path);

      cy.visit(path, { failOnStatusCode: false });

      cy.url().should('include', path);
      expectNotFoundLinks(SIGNED_IN_HREFS);
    });
  });
});

describe('404 page — auth check fails', () => {
  beforeEach(() => {
    cy.loginE2EUser();
  });

  it('answers an unknown path with the signed-out 404 when the session check errors', () => {
    cy.intercept('GET', '**/auth/v1/user*', { statusCode: 500, body: { message: 'auth down' } }).as('getSession');

    cy.visit('/some-unknown', { failOnStatusCode: false });

    expectNotFoundLinks(SIGNED_OUT_HREFS);
  });
});

export {};
