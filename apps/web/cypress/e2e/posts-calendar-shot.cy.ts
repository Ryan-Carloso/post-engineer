import { freezeWindowDate, screenshotFrozenNowMs } from '../capture-mode';

describe('posts calendar shots', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    cy.intercept('GET', '/api/persona/list', { authenticated: true, personas: [] }).as('personas');
    cy.intercept('GET', '/api/schedule', {
      success: true,
      schedules: [
        {
          id: 'schedule-e2e-1',
          persona_id: 'p1',
          providers: ['youtube'],
          youtube_account_ids: [],
          instagram_account_ids: [],
          linkedin_account_ids: [],
          bluesky_account_ids: [],
          days_of_week: [],
          start_hour: null,
          end_hour: null,
          posts_per_day: 1,
          timezone: 'Europe/Lisbon',
          active: true,
        },
      ],
    }).as('schedules');
    cy.intercept('GET', '/api/schedule/status*', {
      success: true,
      upcoming: [],
      recent: [],
      slots: [],
      hasAnyPost: true,
    }).as('status');
  });

  it('opens the network dropdown over an opaque panel on desktop', () => {
    cy.viewport(1440, 900);
    cy.visit('/posts?view=month', { timeout: 120000 });
    cy.get('[data-calendar-card]', { timeout: 60000 }).should('be.visible');

    cy.get('[role="combobox"]').eq(0).should('not.be.disabled');
    cy.get('[role="combobox"]').eq(0).click();
    cy.get('[role="listbox"]:visible', { timeout: 30000 }).should('be.visible');
    cy.get('[role="listbox"]:visible').then(($content) => {
      expect(getComputedStyle($content[0]).backgroundColor, 'network panel background').to.not.eq('rgba(0, 0, 0, 0)');
    });
    cy.get('[role="listbox"]:visible [data-highlighted]')
      .first()
      .then(($item) => {
        expect(getComputedStyle($item[0]).backgroundColor, 'focused network item').to.not.eq('rgb(13, 43, 69)');
      });
    cy.get('body').type('{esc}');
    cy.get('[role="listbox"]').should('not.be.visible');
    cy.get('body').should('not.have.attr', 'data-scroll-locked');
  });

  it('opens the network dropdown over an opaque panel on mobile', () => {
    cy.viewport(390, 844);
    cy.visit('/posts?view=month', { timeout: 120000 });
    cy.get('[data-calendar-card]', { timeout: 60000 }).should('be.visible');

    cy.get('[role="combobox"]').eq(0).should('not.be.disabled');
    cy.get('[role="combobox"]').eq(0).click();
    cy.get('[role="listbox"]:visible', { timeout: 30000 }).should('be.visible');
    cy.get('[role="listbox"]:visible').then(($content) => {
      expect(getComputedStyle($content[0]).backgroundColor, 'network panel background').to.not.eq('rgba(0, 0, 0, 0)');
    });
    cy.get('[role="listbox"]:visible [data-highlighted]')
      .first()
      .then(($item) => {
        expect(getComputedStyle($item[0]).backgroundColor, 'focused network item').to.not.eq('rgb(13, 43, 69)');
      });
    cy.get('body').type('{esc}');
    cy.get('[role="listbox"]').should('not.be.visible');
    cy.get('body').should('not.have.attr', 'data-scroll-locked');
  });

  it('shows the month on desktop and on a phone', () => {
    cy.viewport(1440, 900);
    cy.visit('/posts?view=month');
    cy.get('[data-posts-calendar-month]', { timeout: 30000 }).should('be.visible');
    cy.screenshot('posts-calendar-desktop', { capture: 'viewport' });
    cy.viewport(390, 844);
    cy.get('[data-posts-calendar-month]').should('be.visible');
    cy.screenshot('posts-calendar-mobile', { capture: 'viewport' });
  });

  it('fits every day of the month inside the calendar on a phone, with its count', () => {
    const slot = {
      id: 'slot-mobile-week',
      schedule_id: 'schedule-e2e-1',
      slot_at: new Date(2026, 11, 1, 12, 0, 0, 0).toISOString(),
      status: 'published',
      title: 'Mobile week post',
    };
    cy.intercept('GET', '/api/schedule/status*', {
      success: true,
      upcoming: [slot],
      recent: [],
      slots: [slot],
      hasAnyPost: true,
    }).as('statusWithSlot');
    cy.viewport(390, 844);
    cy.visit('/posts?view=month', {
      timeout: 120000,
      onBeforeLoad(win) {
        freezeWindowDate(win, screenshotFrozenNowMs);
      },
    });
    cy.get('button[data-date]', { timeout: 60000 }).should('have.length', 31);
    cy.get('button[data-date="2026-12-01"] [data-testid="month-persona"]').should('contain', '1');
    cy.get('[data-posts-calendar-month]').then(($month) => {
      const month = $month[0].getBoundingClientRect();
      $month.find('button[data-date]').each((_, day) => {
        const rect = day.getBoundingClientRect();
        expect(rect.left, 'day left inside calendar').to.be.at.least(month.left - 1);
        expect(rect.right, 'day right inside calendar').to.be.at.most(month.right + 1);
      });
    });
    cy.screenshot('posts-calendar-mobile-weeks', { capture: 'viewport' });
  });
});

export {};
