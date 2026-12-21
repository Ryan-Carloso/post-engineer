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

  it('opens the network and persona dropdowns over an opaque panel on desktop', () => {
    cy.intercept('GET', '/api/persona/list', {
      authenticated: true,
      personas: [{ id: 'p1', name: 'Viva Leve', createdAt: '2026-01-01T00:00:00.000Z' }],
    }).as('personasWithOne');
    cy.viewport(1440, 900);
    cy.visit('/posts', { timeout: 120000 });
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

    cy.get('[role="combobox"]').eq(1).click();
    cy.get('[role="listbox"]:visible', { timeout: 30000 }).should('be.visible');
    cy.get('[role="listbox"]:visible [role="option"]', { timeout: 30000 }).should('contain', 'Viva Leve');
    cy.get('[role="listbox"]:visible').then(($content) => {
      expect(getComputedStyle($content[0]).backgroundColor, 'persona panel background').to.not.eq('rgba(0, 0, 0, 0)');
    });
    cy.get('body').type('{esc}');
    cy.get('[role="listbox"]').should('not.be.visible');
    cy.get('body').should('not.have.attr', 'data-scroll-locked');
  });

  it('opens the network and persona dropdowns over an opaque panel on mobile', () => {
    cy.intercept('GET', '/api/persona/list', {
      authenticated: true,
      personas: [{ id: 'p1', name: 'Viva Leve', createdAt: '2026-01-01T00:00:00.000Z' }],
    }).as('personasWithOne');
    cy.viewport(390, 844);
    cy.visit('/posts', { timeout: 120000 });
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

    cy.get('[role="combobox"]').eq(1).click();
    cy.get('[role="listbox"]:visible', { timeout: 30000 }).should('be.visible');
    cy.get('[role="listbox"]:visible [role="option"]', { timeout: 30000 }).should('contain', 'Viva Leve');
    cy.get('[role="listbox"]:visible').then(($content) => {
      expect(getComputedStyle($content[0]).backgroundColor, 'persona panel background').to.not.eq('rgba(0, 0, 0, 0)');
    });
  });

  it('shows one calendar with the day list hidden on desktop and below it on mobile', () => {
    cy.viewport(1440, 900);
    cy.visit('/posts');
    cy.get('[data-calendar-card]', { timeout: 30000 }).should('be.visible');
    cy.get('[data-slot="mini-calendar"]').should('not.exist');
    cy.get('[data-testid="posts-sidebar"]').should('not.exist');
    cy.get('[data-posts-calendar-month]').should('exist');
    cy.get('section[aria-live="polite"]').should('not.exist');
    cy.screenshot('posts-calendar-desktop', { capture: 'viewport' });
    cy.viewport(390, 844);
    cy.get('[data-calendar-card]').should('be.visible');
    cy.get('[data-posts-calendar-month]').should('exist');
    cy.get('section[aria-live="polite"]').should('exist');
    cy.screenshot('posts-calendar-mobile', { capture: 'viewport' });
  });

  it('shows every week of the month inside the calendar on a phone', () => {
    const slotAt = new Date(2026, 11, 1, 12, 0, 0, 0);
    const slot = {
      id: 'slot-mobile-week',
      schedule_id: 'schedule-e2e-1',
      slot_at: slotAt.toISOString(),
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
    cy.visit('/posts', {
      timeout: 120000,
      onBeforeLoad(win) {
        freezeWindowDate(win, screenshotFrozenNowMs);
        win.localStorage.setItem('post-engineer-onboarding-wizard-seen', '1');
      },
    });
    cy.get('[data-calendar-card]', { timeout: 60000 }).should('be.visible');
    cy.get('[data-month-week]').should('have.length', 5);
    cy.get('[data-posts-calendar-month]').then(($month) => {
      const month = $month[0].getBoundingClientRect();
      expect(month.height, 'phone calendar height').to.be.lessThan(844);
      $month.find('[data-month-week]').each((_, week) => {
        const rect = week.getBoundingClientRect();
        expect(rect.top, 'week top inside calendar').to.be.at.least(month.top - 1);
        expect(rect.bottom, 'week bottom inside calendar').to.be.at.most(month.bottom + 1);
        expect(rect.height, 'week height').to.be.greaterThan(40);
      });
      const labels = $month
        .find('div.relative.border-b > div span')
        .filter(':visible')
        .map((_, el) => el.textContent)
        .get();
      expect(labels).to.deep.eq(['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab']);
    });
    cy.get('[data-event-id="slot-mobile-week"]').scrollIntoView().should('be.visible').and('contain', '12:00');
    cy.screenshot('posts-calendar-mobile-weeks', { capture: 'viewport' });
  });
});

export {};